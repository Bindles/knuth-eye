import { compareName, fmtCount, fmtDuration, fmtPct, fmtPctOption, roundValue, siteLabel } from './util.mjs';

const TIMELINE_BUCKETS = 48;
const HOT_WINDOW = 5;
const MAX_FILES = 12;
const MAX_DIRS = 10;
const MAX_SITES = 20;
const MAX_INCLUSIVE = 20;
const MAX_DEPTH_BINS = 16;

function fileLabel(url) {
  if (!url) return '(no source)';
  if (url.startsWith('node:')) return url;
  let text = url.startsWith('file://') ? url.slice(7) : url;
  if (url.startsWith('file://')) {
    try {
      text = decodeURIComponent(text);
    } catch {
      // keep the raw path when it cannot be decoded
    }
  }
  text = text.replace(/\\/g, '/');
  const parts = text.split('/').filter(Boolean);
  if (parts.length <= 2) return parts.join('/') || url;
  return parts.slice(-2).join('/');
}

function moduleOf(url) {
  if (!url) return { name: '(no source)', kind: 'unknown' };
  if (url.startsWith('node:')) {
    const parts = url.split('/');
    return { name: parts.slice(0, 2).join('/'), kind: 'runtime' };
  }
  const normalized = url.replace(/\\/g, '/');
  const dependency = /\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(normalized);
  if (dependency) return { name: dependency[1], kind: 'dependency' };
  const parts = normalized.replace(/^file:\/\//, '').split('/').filter(Boolean);
  const directories = parts.slice(0, -1).filter((part) => !/^[A-Za-z]:$/.test(part));
  return { name: directories.length ? directories.slice(-2).join('/') : '(root)', kind: 'project' };
}

function share(self, total) {
  return total > 0 ? (self / total) * 100 : 0;
}

function medianWeighted(entries, total) {
  if (!entries.length || total <= 0) return null;
  let accumulated = 0;
  for (const entry of entries) {
    accumulated += entry.weight;
    if (accumulated >= total / 2 - 1e-9) return entry.value;
  }
  return entries[entries.length - 1].value;
}

function quantileWeighted(entries, total, fraction) {
  if (!entries.length || total <= 0) return null;
  let accumulated = 0;
  for (const entry of entries) {
    accumulated += entry.weight;
    if (accumulated >= total * fraction - 1e-9) return entry.value;
  }
  return entries[entries.length - 1].value;
}

function median(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function buildTimeline(analysis) {
  if (analysis.unit !== 'ms') return null;
  const timed = [];
  let timedWeight = 0;
  let duration = 0;
  for (const stack of analysis.exportStacks) {
    if (!Number.isFinite(stack.at) || stack.at < 0) continue;
    timed.push(stack);
    timedWeight += stack.weight;
    const end = stack.at + stack.weight;
    if (end > duration) duration = end;
  }
  if (!timed.length || duration <= 0 || timedWeight < analysis.total * 0.5) return null;

  const buckets = Array.from({ length: TIMELINE_BUCKETS }, () => 0);
  for (const stack of timed) {
    let index = Math.floor((stack.at / duration) * TIMELINE_BUCKETS);
    if (index < 0) index = 0;
    if (index >= TIMELINE_BUCKETS) index = TIMELINE_BUCKETS - 1;
    buckets[index] += stack.weight;
  }
  const peak = Math.max(...buckets);
  let windowStart = 0;
  let windowWeight = 0;
  for (let index = 0; index < HOT_WINDOW; index += 1) windowWeight += buckets[index];
  let best = windowWeight;
  for (let index = HOT_WINDOW; index < buckets.length; index += 1) {
    windowWeight += buckets[index] - buckets[index - HOT_WINDOW];
    if (windowWeight > best + 1e-9) {
      best = windowWeight;
      windowStart = index - HOT_WINDOW + 1;
    }
  }
  return {
    durationMs: roundValue(duration, 3),
    bucketMs: roundValue(duration / TIMELINE_BUCKETS, 3),
    sampledMs: roundValue(timedWeight, 3),
    partial: timedWeight < analysis.total * 0.999,
    peakSharePct: roundValue(share(peak, timedWeight), 3),
    hot: {
      startPct: roundValue((windowStart / TIMELINE_BUCKETS) * 100, 3),
      endPct: roundValue(((windowStart + HOT_WINDOW) / TIMELINE_BUCKETS) * 100, 3),
      sharePct: roundValue(share(best, timedWeight), 3),
    },
    buckets: buckets.map((weight, index) => ({
      index,
      startMs: roundValue((index / TIMELINE_BUCKETS) * duration, 3),
      weight: roundValue(weight, 3),
      sharePct: roundValue(share(weight, timedWeight), 3),
    })),
  };
}

function buildDepth(analysis) {
  const weighted = new Map();
  const samples = new Map();
  let weightedDepth = 0;
  let max = 0;
  for (const stack of analysis.exportStacks) {
    const depth = stack.frames.length;
    weighted.set(depth, (weighted.get(depth) || 0) + stack.weight);
    samples.set(depth, (samples.get(depth) || 0) + 1);
    weightedDepth += depth * stack.weight;
    if (depth > max) max = depth;
  }
  const entries = [...weighted.entries()]
    .map(([value, weight]) => ({ value, weight }))
    .sort((a, b) => a.value - b.value);
  const cap = Math.min(max, MAX_DEPTH_BINS);
  const bins = [];
  for (let depth = 1; depth <= cap; depth += 1) {
    const weight = weighted.get(depth) || 0;
    bins.push({
      depth,
      capped: depth === cap && max > cap,
      stacks: samples.get(depth) || 0,
      weight: roundValue(weight, 3),
      sharePct: roundValue(share(weight, analysis.total), 3),
    });
  }
  if (max > cap) {
    let tailWeight = 0;
    let tailStacks = 0;
    for (const [depth, weight] of weighted) {
      if (depth <= cap) continue;
      tailWeight += weight;
      tailStacks += samples.get(depth) || 0;
    }
    bins[bins.length - 1].weight = roundValue(tailWeight, 3);
    bins[bins.length - 1].stacks = tailStacks;
    bins[bins.length - 1].sharePct = roundValue(share(tailWeight, analysis.total), 3);
  }
  return {
    mean: roundValue(analysis.total > 0 ? weightedDepth / analysis.total : 0, 3),
    median: medianWeighted(entries, analysis.total),
    p90: quantileWeighted(entries, analysis.total, 0.9),
    max,
    histogram: bins,
  };
}

function buildTree(analysis) {
  let nodes = 0;
  let leaves = 0;
  let branches = 0;
  let maxChildren = 0;
  let totalChildren = 0;
  let widest = null;
  const pending = [analysis.root];
  while (pending.length) {
    const node = pending.pop();
    const children = [...node.children.values()];
    if (children.length > maxChildren) {
      maxChildren = children.length;
      widest = { name: node === analysis.root ? 'all' : node.name, children: children.length, total: node.total };
    }
    for (const child of children) {
      nodes += 1;
      if (child.children.size === 0) leaves += 1;
      else {
        branches += 1;
        totalChildren += child.children.size;
      }
      pending.push(child);
    }
  }
  return {
    nodes,
    leaves,
    branches,
    maxChildren,
    meanChildren: branches > 0 ? roundValue(totalChildren / branches, 3) : 0,
    widest,
  };
}

function buildRecursion(analysis) {
  let stacks = 0;
  let repeatedFrames = 0;
  let maxRepeat = 0;
  for (const stack of analysis.exportStacks) {
    const counts = new Map();
    for (const name of stack.frames) counts.set(name, (counts.get(name) || 0) + 1);
    let repeated = 0;
    let deepest = 0;
    for (const count of counts.values()) {
      if (count > 1) {
        repeated += count - 1;
        if (count > deepest) deepest = count;
      }
    }
    if (repeated > 0) {
      stacks += 1;
      repeatedFrames += repeated;
      if (deepest > maxRepeat) maxRepeat = deepest;
    }
  }
  return { stacks, repeatedFrames, maxRepeat };
}

function buildQuality(analysis, details) {
  const total = analysis.total;
  const codeSelf = analysis.frames.reduce((sum, frame) => sum + (frame.kind === 'code' ? frame.self : 0), 0);
  const runtimeSelf = analysis.frames.reduce((sum, frame) => sum + (frame.kind === 'runtime' ? frame.self : 0), 0);
  const unknownSelf = analysis.frames.reduce((sum, frame) => sum + (frame.kind === 'unknown' ? frame.self : 0), 0);
  const metadataPct = share(codeSelf, total);
  const runtimePct = share(runtimeSelf, total);
  const unknownPct = share(unknownSelf, total);
  const notes = [];

  if (analysis.unit !== 'ms') {
    notes.push({
      level: 'info',
      text: 'sample-weighted profile: counts, not milliseconds. Shares are comparable across runs; absolute times are not.',
    });
  }
  if (!details.timeline) {
    notes.push({ level: 'info', text: 'no timeline: this profile format does not carry sample timestamps.' });
  }
  if (details.sampling.intervalMs !== null && analysis.unit === 'ms') {
    if (details.sampling.intervalMs > 5) {
      notes.push({
        level: 'warn',
        text: `the sampler fired about every ${details.sampling.intervalMs.toFixed(1)} ms: short functions can slip between samples.`,
      });
    }
  }
  if (analysis.sampleCount < 200) {
    notes.push({
      level: 'info',
      text: `only ${fmtCount(analysis.sampleCount)} samples: percentages are coarse. Profile longer or use --repeat for a steadier read.`,
    });
  }
  if (unknownPct > 0.5) {
    notes.push({
      level: metadataPct < 60 ? 'warn' : 'info',
      text: `${fmtPct(unknownPct)} of self time has no file and line: source attribution is partial.`,
    });
  }
  if (runtimePct > 25) {
    notes.push({
      level: 'warn',
      text: `${fmtPct(runtimePct)} of measured time is runtime overhead (GC, node internals, native); --no-collapse-internals splits it apart.`,
    });
  }
  if (analysis.excluded.idleCount > 0) {
    notes.push({
      level: 'info',
      text: `${fmtCount(analysis.excluded.idleCount)} idle samples (${fmtDuration(analysis.excluded.idleWeight, 'ms')}) were excluded; shares describe active code.`,
    });
  }
  if (details.wallMs > 0 && analysis.unit === 'ms' && analysis.total < details.wallMs * 0.8) {
    notes.push({
      level: 'info',
      text: `the profile covers ${fmtDuration(details.wallMs, 'ms')} of wall clock; ${fmtDuration(details.wallMs - analysis.total, 'ms')} was idle, waiting or unsampled.`,
    });
  }
  if (analysis.criticalTimePct < 55) {
    notes.push({
      level: 'info',
      text: `the critical ${fmtPctOption(analysis.criticalPct)}% carries only ${fmtPct(analysis.criticalTimePct)}: read the stacks and the coverage set, not one frame.`,
    });
  }
  if (analysis.frames[0] && analysis.frames[0].sharePct >= 40) {
    notes.push({
      level: 'good',
      text: `${analysis.frames[0].name} alone holds ${fmtPct(analysis.frames[0].sharePct)} of measured time: it is the main lever.`,
    });
  }
  if (details.recursion.stacks > 0) {
    notes.push({
      level: 'info',
      text: `${fmtCount(details.recursion.stacks)} sampled stacks recurse (up to ${details.recursion.maxRepeat} times); self time inside recursion is counted once per sample.`,
    });
  }

  let score = 100;
  if (analysis.sampleCount < 100) score -= 25;
  else if (analysis.sampleCount < 500) score -= 10;
  if (metadataPct < 60) score -= 20;
  else if (metadataPct < 90) score -= 10;
  if (analysis.criticalTimePct < 55) score -= 10;
  if (details.sampling.intervalMs !== null && details.sampling.intervalMs > 5) score -= 10;
  if (analysis.frameCount < 10) score -= 10;
  if (score < 0) score = 0;
  const grade = score >= 90 ? 'excellent' : score >= 75 ? 'good' : score >= 55 ? 'fair' : 'weak';
  return {
    score,
    grade,
    metadataPct: roundValue(100 - unknownPct, 3),
    codePct: roundValue(share(codeSelf, total), 3),
    runtimePct: roundValue(runtimePct, 3),
    unknownPct: roundValue(unknownPct, 3),
    notes,
  };
}

export function buildInsights(analysis, profileMeta = {}) {
  const total = analysis.total;
  const files = new Map();
  const directories = new Map();
  const sites = new Map();
  const criticalNames = new Set(analysis.critical.map((frame) => frame.name));

  const fileEntry = (url) => {
    const key = url || '';
    let entry = files.get(key);
    if (!entry) {
      entry = { url: key || null, label: fileLabel(key), self: 0, frames: new Set(), critical: new Set(), line: '' };
      files.set(key, entry);
    }
    return entry;
  };
  const directoryEntry = (url) => {
    const info = moduleOf(url);
    const key = `${info.kind}\u0000${info.name}`;
    let entry = directories.get(key);
    if (!entry) {
      entry = { name: info.name, kind: info.kind, self: 0, frames: new Set() };
      directories.set(key, entry);
    }
    return entry;
  };
  const siteEntry = (url, line, label) => {
    const key = `${url}\u0000${line}`;
    let entry = sites.get(key);
    if (!entry) {
      entry = { url, line, label, self: 0, frames: new Map(), critical: false };
      sites.set(key, entry);
    }
    return entry;
  };

  for (const frame of analysis.frames) {
    const frameSites = frame.sites ? [...frame.sites.values()] : [];
    if (!frameSites.length) {
      fileEntry('').self += frame.self;
      directoryEntry('').self += frame.self;
      continue;
    }
    const urls = new Set();
    for (const site of frameSites) {
      const url = site.url || '';
      urls.add(url);
      const file = fileEntry(url);
      file.self += site.self;
      if (criticalNames.has(frame.name)) file.critical.add(frame.name);

      const directory = directoryEntry(url);
      directory.self += site.self;

      const entry = siteEntry(url, site.line, site.label || siteLabel(url, site.line));
      entry.self += site.self;
      entry.frames.set(frame.name, (entry.frames.get(frame.name) || 0) + site.self);
      if (criticalNames.has(frame.name)) entry.critical = true;
    }
    for (const url of urls) {
      if (url) fileEntry(url).frames.add(frame.name);
      if (url) directoryEntry(url).frames.add(frame.name);
    }
  }

  const fileList = [...files.values()]
    .map((entry) => ({
      url: entry.url,
      label: entry.label,
      self: entry.self,
      sharePct: share(entry.self, total),
      frames: entry.frames.size,
      criticalFrames: entry.critical.size,
      critical: entry.critical.size > 0,
    }))
    .filter((entry) => entry.self > 0)
    .sort((a, b) => b.self - a.self || compareName(a.label, b.label));
  const directoryList = [...directories.values()]
    .map((entry) => ({
      name: entry.name,
      kind: entry.kind,
      self: entry.self,
      sharePct: share(entry.self, total),
      frames: entry.frames.size,
    }))
    .filter((entry) => entry.self > 0)
    .sort((a, b) => b.self - a.self || compareName(a.name, b.name));
  const siteList = [...sites.values()]
    .map((entry) => {
      let frame = null;
      let best = -1;
      for (const [name, weight] of entry.frames) {
        if (weight > best) {
          best = weight;
          frame = name;
        }
      }
      return {
        frame,
        site: entry.label,
        url: entry.url,
        line: entry.line,
        self: entry.self,
        sharePct: share(entry.self, total),
        critical: entry.critical,
      };
    })
    .filter((entry) => entry.self > 0)
    .sort((a, b) => b.self - a.self || compareName(a.frame || '', b.frame || ''));
  const unknownSelf = documentSelf(files, '');
  const attributedFiles = fileList.filter((entry) => entry.url !== null).length;

  const tree = buildTree(analysis);
  const inclusiveMap = new Map();
  const pending = [analysis.root];
  while (pending.length) {
    const node = pending.pop();
    for (const child of node.children.values()) {
      let entry = inclusiveMap.get(child.name);
      if (!entry) {
        entry = { name: child.name, total: 0, self: 0, occurrences: 0 };
        inclusiveMap.set(child.name, entry);
      }
      entry.total += child.total;
      entry.self += child.self;
      entry.occurrences += 1;
      pending.push(child);
    }
  }
  const inclusive = [...inclusiveMap.values()]
    .map((entry) => ({ ...entry, sharePct: share(entry.total, total) }))
    .sort((a, b) => b.total - a.total || compareName(a.name, b.name));

  const depth = buildDepth(analysis);
  const timeline = buildTimeline(analysis);
  const recursion = buildRecursion(analysis);
  const sampling = {
    intervalMs: analysis.unit === 'ms' ? median(analysis.exportStacks.map((stack) => stack.weight)) : null,
    samples: analysis.sampleCount,
  };
  sampling.hz = sampling.intervalMs && sampling.intervalMs > 0 ? roundValue(1000 / sampling.intervalMs, 2) : null;
  const details = {
    wallMs: Number.isFinite(profileMeta.wallMs) ? profileMeta.wallMs : 0,
    timeline,
    sampling,
    recursion,
  };
  const quality = buildQuality(analysis, details);

  return {
    counts: {
      files: attributedFiles,
      directories: directoryList.filter((entry) => entry.kind !== 'unknown').length,
      sites: siteList.length,
      unknownFiles: files.has('') ? 1 : 0,
      unknownSelf: roundValue(unknownSelf, 3),
    },
    quality,
    sampling,
    timeline,
    files: fileList.slice(0, MAX_FILES),
    directories: directoryList.slice(0, MAX_DIRS),
    sites: siteList.slice(0, MAX_SITES),
    inclusive: inclusive.slice(0, MAX_INCLUSIVE),
    depth,
    tree,
    recursion,
    wallMs: details.wallMs,
    format: profileMeta.format || null,
    parts: profileMeta.parts ?? 1,
  };
}

function documentSelf(files, key) {
  const entry = files.get(key);
  return entry ? entry.self : 0;
}

export function insightsJson(insights) {
  return {
    counts: insights.counts,
    quality: {
      score: insights.quality.score,
      grade: insights.quality.grade,
      metadataPct: insights.quality.metadataPct,
      codePct: insights.quality.codePct,
      runtimePct: insights.quality.runtimePct,
      unknownPct: insights.quality.unknownPct,
      samplingIntervalMs: insights.sampling.intervalMs === null ? null : roundValue(insights.sampling.intervalMs, 4),
      samplingHz: insights.sampling.hz,
      notes: insights.quality.notes.map((note) => ({ level: note.level, text: note.text })),
    },
    wallMs: insights.wallMs > 0 ? roundValue(insights.wallMs, 3) : null,
    timeline: insights.timeline
      ? {
          bucketMs: insights.timeline.bucketMs,
          durationMs: insights.timeline.durationMs,
          hot: insights.timeline.hot,
          partial: insights.timeline.partial,
          buckets: insights.timeline.buckets,
        }
      : null,
    files: insights.files.map((entry) => ({
      path: entry.url,
      label: entry.label,
      self: roundValue(entry.self, 3),
      sharePct: roundValue(entry.sharePct, 3),
      frames: entry.frames,
      criticalFrames: entry.criticalFrames,
    })),
    directories: insights.directories.map((entry) => ({
      name: entry.name,
      kind: entry.kind,
      self: roundValue(entry.self, 3),
      sharePct: roundValue(entry.sharePct, 3),
      frames: entry.frames,
    })),
    hotSites: insights.sites.map((entry) => ({
      frame: entry.frame,
      site: entry.site,
      path: entry.url,
      line: entry.line,
      self: roundValue(entry.self, 3),
      sharePct: roundValue(entry.sharePct, 3),
      critical: entry.critical,
    })),
    inclusive: insights.inclusive.map((entry) => ({
      name: entry.name,
      total: roundValue(entry.total, 3),
      sharePct: roundValue(entry.sharePct, 3),
      self: roundValue(entry.self, 3),
      occurrences: entry.occurrences,
    })),
    depth: insights.depth,
    tree: insights.tree,
    recursion: insights.recursion,
  };
}
