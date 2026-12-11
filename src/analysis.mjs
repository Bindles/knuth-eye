import { UsageError } from './errors.mjs';
import { compareName, fmtPct, fmtPctOption, siteLabel } from './util.mjs';

const RUNTIME_BUCKETS = new Set(['(idle)', '(program)', '(garbage collector)', '(node internals)', '(native)']);

export function isRuntimeFrame(name, url) {
  if (name === '(collapsed)') return false;
  if (RUNTIME_BUCKETS.has(name)) return true;
  return Boolean(url && url.startsWith('node:'));
}

function frameKind(name, url) {
  if (isRuntimeFrame(name, url)) return 'runtime';
  if (!url) return 'unknown';
  return 'code';
}

export function analyze(stacks, options = {}) {
  const criticalPct = options.criticalPct ?? 3;
  const coveragePct = options.coveragePct ?? 97;
  const includeIdle = options.includeIdle === true;
  const collapseInternals = options.collapseInternals !== false;
  const unit = options.unit === 'samples' ? 'samples' : 'ms';
  const topStacks = options.topStacks ?? 25;

  if (!(Number.isFinite(criticalPct) && criticalPct > 0 && criticalPct <= 100)) {
    throw new UsageError('--critical must be a number greater than 0 and at most 100');
  }
  if (!(Number.isFinite(coveragePct) && coveragePct > 0 && coveragePct <= 100)) {
    throw new UsageError('--coverage must be a number greater than 0 and at most 100');
  }

  let collapseRegex = null;
  if (options.collapsePattern) {
    try {
      collapseRegex = new RegExp(String(options.collapsePattern));
    } catch (error) {
      throw new UsageError(`--collapse is not a valid regular expression: ${error.message}`);
    }
  }

  const root = { name: 'all', depth: 0, self: 0, total: 0, children: new Map() };
  const aggregates = new Map();
  const nameCache = new WeakMap();
  const excluded = { idleCount: 0, idleWeight: 0, emptyCount: 0, zeroCount: 0 };
  const included = [];
  let total = 0;
  let sampleCount = 0;
  let maxDepth = 0;

  const displayName = (ref) => {
    if (nameCache.has(ref)) return nameCache.get(ref);
    const raw = ref.name || '(anonymous)';
    const url = ref.url || '';
    let name;
    if (raw === '(root)') {
      name = null;
    } else if (
      collapseInternals &&
      (url.startsWith('node:') || url.startsWith('internal/') || raw.startsWith('node:') || raw.startsWith('internal/'))
    ) {
      name = '(node internals)';
    } else if (collapseRegex && (collapseRegex.test(raw) || (url && collapseRegex.test(url)))) {
      name = '(collapsed)';
    } else {
      name = raw;
    }
    nameCache.set(ref, name);
    return name;
  };

  for (const sample of stacks) {
    const weight = sample.weight;
    if (!Number.isFinite(weight) || weight <= 0) {
      excluded.zeroCount += 1;
      continue;
    }
    const names = [];
    let leaf = null;
    for (const ref of sample.frames) {
      const name = displayName(ref);
      if (name === null) continue;
      if (names.length && names[names.length - 1] === name) continue;
      names.push(name);
      leaf = ref;
    }
    if (!names.length) {
      excluded.emptyCount += 1;
      continue;
    }
    const leafName = names[names.length - 1];
    if (leafName === '(idle)' && !includeIdle) {
      excluded.idleCount += 1;
      excluded.idleWeight += weight;
      continue;
    }

    total += weight;
    sampleCount += 1;
    included.push({ frames: names, weight, at: Number.isFinite(sample.at) ? sample.at : null });

    let node = root;
    node.total += weight;
    for (let depth = 0; depth < names.length; depth += 1) {
      const name = names[depth];
      let child = node.children.get(name);
      if (!child) {
        child = { name, depth: depth + 1, self: 0, total: 0, children: new Map() };
        node.children.set(name, child);
      }
      child.total += weight;
      node = child;
      if (depth === names.length - 1) node.self += weight;
      if (node.depth > maxDepth) maxDepth = node.depth;

      let aggregate = aggregates.get(name);
      if (!aggregate) {
        aggregate = { name, kind: 'unknown', self: 0, sites: new Map() };
        aggregates.set(name, aggregate);
      }
      if (depth === names.length - 1) {
        aggregate.self += weight;
        aggregate.kind = frameKind(name, (leaf && leaf.url) || '');
      }
    }

    const leafAggregate = aggregates.get(leafName);
    if (leaf && leaf.url) {
      const key = `${leaf.url}\u0000${leaf.line}`;
      let site = leafAggregate.sites.get(key);
      if (!site) {
        site = { url: leaf.url, line: leaf.line, self: 0, label: siteLabel(leaf.url, leaf.line) };
        leafAggregate.sites.set(key, site);
      }
      site.self += weight;
    }
  }

  if (!(total > 0)) {
    throw new UsageError('profile has no measurable samples: everything was idle, empty or zero-weight');
  }

  const frames = [...aggregates.values()].filter((frame) => frame.self > 0);
  frames.sort((a, b) => b.self - a.self || compareName(a.name, b.name));

  let cumulativeSelf = 0;
  for (const frame of frames) {
    cumulativeSelf += frame.self;
    frame.sharePct = (frame.self / total) * 100;
    frame.cumulativePct = (cumulativeSelf / total) * 100;
    let best = null;
    for (const site of frame.sites.values()) {
      if (!best || site.self > best.self) best = site;
    }
    frame.site = best ? { label: best.label, url: best.url, line: best.line } : null;
    frame.critical = false;
    frame.knuth = false;
  }

  const frameCount = frames.length;
  const criticalCount = Math.max(1, Math.ceil((frameCount * criticalPct) / 100));
  const critical = frames.slice(0, Math.min(criticalCount, frameCount));
  for (const frame of critical) frame.critical = true;

  const coverageTarget = total * (coveragePct / 100);
  const knuth = [];
  let accumulated = 0;
  for (const frame of frames) {
    knuth.push(frame);
    accumulated += frame.self;
    if (accumulated >= coverageTarget - 1e-9) break;
  }
  for (const frame of knuth) frame.knuth = true;

  const criticalSelf = critical.reduce((sum, frame) => sum + frame.self, 0);
  const criticalTimePct = (criticalSelf / total) * 100;
  const criticalCode = critical.reduce((sum, frame) => sum + (frame.kind === 'code' ? frame.self : 0), 0);
  const criticalRuntime = critical.reduce((sum, frame) => sum + (frame.kind === 'runtime' ? frame.self : 0), 0);
  const criticalUnknown = critical.reduce((sum, frame) => sum + (frame.kind === 'unknown' ? frame.self : 0), 0);
  const criticalHasMetadata = criticalUnknown < criticalSelf;
  const knuthSelf = knuth.reduce((sum, frame) => sum + frame.self, 0);

  const sortedIncluded = included.slice().sort((a, b) => b.weight - a.weight);
  const seenStacks = new Set();
  const sortedStacks = [];
  for (const stack of sortedIncluded) {
    const key = stack.frames.join('\u0001');
    if (seenStacks.has(key)) continue;
    seenStacks.add(key);
    sortedStacks.push({ frames: stack.frames, weight: stack.weight, sharePct: (stack.weight / total) * 100 });
    if (sortedStacks.length >= topStacks) break;
  }

  return {
    unit,
    total,
    sampleCount,
    rawSampleCount: stacks.length,
    frameCount,
    frames,
    critical,
    knuth,
    criticalPct,
    coveragePct,
    criticalTimePct,
    criticalAttributablePct: criticalSelf > 0 && criticalHasMetadata ? (criticalCode / criticalSelf) * 100 : null,
    criticalUnknownPct: criticalSelf > 0 ? (criticalUnknown / criticalSelf) * 100 : 0,
    knuthFramePct: (knuth.length / frameCount) * 100,
    knuthTimePct: (knuthSelf / total) * 100,
    maxDepth,
    excluded,
    root,
    stacks: sortedStacks,
    exportStacks: sortedIncluded,
  };
}

export function knuthVerdict(analysis) {
  const label = `the critical ${fmtPctOption(analysis.criticalPct)}%`;
  const criticalCount = analysis.critical.length;
  const frameCount = analysis.frameCount;
  const coverageCount = analysis.knuth.length;
  const coverageFrames = fmtPct(analysis.knuthFramePct);
  const criticalTime = fmtPct(analysis.criticalTimePct);
  const coverage = fmtPctOption(analysis.coveragePct);
  const defaults = analysis.criticalPct === 3 && analysis.coveragePct === 97;
  const frameWord = criticalCount === 1 ? 'frame' : 'frames';
  const caveat =
    frameCount > 0 && frameCount < 10
      ? `only ${frameCount} code frame${frameCount === 1 ? '' : 's'}: the critical ${fmtPctOption(analysis.criticalPct)}% is ${criticalCount} ${frameWord}, so read the verdict as indicative`
      : null;

  let verdict;
  if (!frameCount) {
    verdict = { code: 'empty', headline: 'no code frames to rank', advice: 'the profile has no samples in code frames' };
  } else if (analysis.criticalTimePct >= analysis.coveragePct - 0.05) {
    verdict = {
      code: 'confirmed',
      headline: `${label} carries ${criticalTime} of the time - ${defaults ? "Knuth's 97/3 rule holds." : `it clears the ${coverage}% coverage target.`}`,
      advice:
        criticalCount === 1
          ? `Optimize this frame and stop: the other ${frameCount - criticalCount} code frames do not matter.`
          : `Optimize these ${criticalCount} frames and stop: the other ${frameCount - criticalCount} code frames do not matter.`,
    };
  } else if (analysis.criticalTimePct >= 80) {
    verdict = {
      code: 'mostly',
      headline: `${label} carries ${criticalTime} - the time is concentrated in a handful of frames.`,
      advice: `Optimize the ${criticalCount} critical ${frameWord} first. Reaching ${coverage}% takes ${coverageCount} frames (${coverageFrames} of the code), but each one is individually cold.`,
    };
  } else if (analysis.criticalTimePct >= 55) {
    verdict = {
      code: 'split',
      headline: `${label} carries ${criticalTime} - a hot core plus a real tail.`,
      advice: `Optimize the ${criticalCount} critical ${frameWord}, then look at the slowest stacks below: ${coverageCount} frames (${coverageFrames} of the code) make up ${coverage}% of the time.`,
    };
  } else {
    verdict = {
      code: 'diffuse',
      headline: `${label} carries only ${criticalTime} - the time is spread thin.`,
      advice: `There is no small silver bullet here: ${coverageCount} frames (${coverageFrames} of the code) are needed for ${coverage}% of the time. Suspect I/O, GC or waiting, and read the slowest stacks rather than single frames.`,
    };
  }

  return { ...verdict, caveat };
}

export function knuthModelLabel(analysis) {
  if (analysis.criticalPct === 3 && analysis.coveragePct === 97) return '97% of the time lives in 3% of the code';
  return `${fmtPctOption(analysis.coveragePct)}% of the time in ${fmtPctOption(analysis.criticalPct)}% of the code`;
}
