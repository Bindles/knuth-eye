import fs from 'node:fs';
import { UsageError } from './errors.mjs';

const TIME_UNITS = new Map([
  ['milliseconds', 1],
  ['microseconds', 1e-3],
  ['nanoseconds', 1e-6],
  ['seconds', 1e3],
]);

function unitFactor(unit) {
  if (!unit) return null;
  return TIME_UNITS.has(unit) ? TIME_UNITS.get(unit) : null;
}

function refFor(frame) {
  return {
    name: frame && frame.name !== undefined && frame.name !== null ? String(frame.name) : '(anonymous)',
    url: frame && frame.file ? String(frame.file) : frame && frame.url ? String(frame.url) : '',
    line: frame && Number.isFinite(frame.line) ? frame.line : -1,
  };
}

export function parseV8Profile(json, source = '') {
  const nodes = Array.isArray(json.nodes) ? json.nodes : null;
  if (!nodes) throw new UsageError(`${source || 'profile'} is not a V8 .cpuprofile (missing "nodes")`);
  const byId = new Map();
  for (const node of nodes) {
    if (node && Number.isFinite(node.id)) byId.set(node.id, node);
  }
  const parent = new Map();
  for (const node of nodes) {
    if (!node || !Array.isArray(node.children)) continue;
    for (const childId of node.children) parent.set(childId, node.id);
  }
  const refs = new Map();
  const refForId = (id) => {
    if (refs.has(id)) return refs.get(id);
    const node = byId.get(id);
    if (!node) {
      refs.set(id, null);
      return null;
    }
    const callFrame = node.callFrame || {};
    const rawName = callFrame.functionName ? String(callFrame.functionName) : '';
    const ref = {
      name: rawName || (callFrame.url ? '(anonymous)' : '(native)'),
      url: callFrame.url ? String(callFrame.url) : '',
      line: Number.isFinite(callFrame.lineNumber) ? callFrame.lineNumber : -1,
    };
    refs.set(id, ref);
    return ref;
  };
  const stackFor = (leafId) => {
    const frames = [];
    let id = leafId;
    let guard = 0;
    while (id !== undefined && guard < 100000) {
      const ref = refForId(id);
      if (ref) frames.push(ref);
      id = parent.get(id);
      guard += 1;
    }
    frames.reverse();
    if (frames.length && frames[0].name === '(root)') frames.shift();
    return frames;
  };

  const spanMs = Number.isFinite(json.endTime) && Number.isFinite(json.startTime) ? (json.endTime - json.startTime) / 1000 : 0;
  const stacks = [];
  const samples = Array.isArray(json.samples) ? json.samples : [];

  if (samples.length > 0) {
    const deltas = Array.isArray(json.timeDeltas) && json.timeDeltas.length === samples.length ? json.timeDeltas : null;
    const uniform = spanMs > 0 ? spanMs / samples.length : 1;
    let clock = 0;
    let timed = deltas !== null;
    for (let index = 0; index < samples.length; index += 1) {
      const weight = deltas && Number.isFinite(deltas[index]) ? deltas[index] / 1000 : uniform;
      if (!(weight > 0)) continue;
      const at = deltas ? clock : null;
      if (deltas) clock += weight;
      const frames = stackFor(samples[index]);
      if (!frames.length) continue;
      stacks.push({ frames, weight, at });
    }
    if (!stacks.length) {
      timed = false;
      for (let index = 0; index < samples.length; index += 1) {
        const frames = stackFor(samples[index]);
        if (!frames.length) continue;
        stacks.push({ frames, weight: uniform });
      }
    }
    if (!stacks.length) throw new UsageError(`${source || 'profile'} contains no usable samples`);
    return {
      format: 'v8',
      unit: 'ms',
      stacks,
      meta: { format: 'v8', sources: [source].filter(Boolean), wallMs: spanMs, samples: samples.length, timed },
    };
  }

  const hits = nodes.filter((node) => node && Number.isFinite(node.hitCount) && node.hitCount > 0);
  if (!hits.length) throw new UsageError(`${source || 'profile'} contains no samples`);
  const totalHits = hits.reduce((total, node) => total + node.hitCount, 0);
  const perHit = spanMs > 0 ? spanMs / totalHits : 1;
  for (const node of hits) {
    const frames = stackFor(node.id);
    if (!frames.length) continue;
    stacks.push({ frames, weight: node.hitCount * perHit });
  }
  if (!stacks.length) throw new UsageError(`${source || 'profile'} contains no usable samples`);
  return {
    format: 'v8',
    unit: 'ms',
    stacks,
    meta: { format: 'v8', sources: [source].filter(Boolean), wallMs: spanMs, samples: totalHits, estimated: true, timed: false },
  };
}

export function parseSpeedscope(json, source = '') {
  const profiles = Array.isArray(json.profiles) ? json.profiles : [json];
  const sharedFrames = json.shared && Array.isArray(json.shared.frames) ? json.shared.frames : null;
  const stacks = [];
  const units = new Set();
  let sampleCount = 0;
  let timed = false;
  let wallMs = 0;

  for (const profile of profiles) {
    if (!profile || typeof profile !== 'object') continue;
    const frames = Array.isArray(profile.frames) ? profile.frames : sharedFrames;
    if (!Array.isArray(frames)) throw new UsageError(`${source || 'profile'} is not a valid speedscope file (missing frames)`);
    const refs = frames.map(refFor);
    const factor = unitFactor(profile.unit);

    if (profile.type === 'sampled') {
      const samples = Array.isArray(profile.samples) ? profile.samples : [];
      const weights = Array.isArray(profile.weights) ? profile.weights : null;
      const start = Number(profile.startValue ?? 0);
      const end = Number(profile.endValue ?? 0);
      let clock = 0;
      for (let index = 0; index < samples.length; index += 1) {
        const indexes = samples[index];
        const raw = weights && Number.isFinite(weights[index]) ? weights[index] : end > start ? (end - start) / samples.length : 1;
        const weight = factor === null ? raw : raw * factor;
        const at = factor === null ? null : clock * factor;
        clock += raw;
        if (!(weight > 0) || !Array.isArray(indexes)) continue;
        const stackRefs = indexes.map((frameIndex) => refs[frameIndex]).filter(Boolean);
        if (!stackRefs.length) continue;
        stacks.push({ frames: stackRefs, weight, at });
        sampleCount += 1;
        if (factor !== null) timed = true;
      }
      units.add(factor === null ? 'samples' : 'ms');
      if (factor !== null && end > start) wallMs += (end - start) * factor;
      continue;
    }

    if (profile.type === 'evented') {
      const events = Array.isArray(profile.events) ? profile.events : [];
      const open = [];
      const base = events.length ? Number(events[0].at ?? 0) : 0;
      let last = base;
      for (const event of events) {
        if (!event) continue;
        const at = Number(event.at ?? 0);
        const dt = at - last;
        if (dt > 0 && open.length > 0) {
          const stackRefs = open.map((frameIndex) => refs[frameIndex]).filter(Boolean);
          if (stackRefs.length) {
            const weight = factor === null ? dt : dt * factor;
            stacks.push({ frames: stackRefs, weight, at: factor === null ? null : (last - base) * factor });
            sampleCount += 1;
            if (factor !== null) timed = true;
          }
        }
        last = at;
        if (event.type === 'O' || event.type === 'Open') {
          open.push(event.frame);
        } else if (event.type === 'C' || event.type === 'Close') {
          const position = open.lastIndexOf(event.frame);
          if (position >= 0) open.splice(position, 1);
          else open.pop();
        }
      }
      units.add(factor === null ? 'samples' : 'ms');
      if (factor !== null && events.length) {
        const finish = Number(events[events.length - 1].at ?? base);
        wallMs += Math.max(0, (finish - base) * factor);
      }
      continue;
    }

    throw new UsageError(`${source || 'profile'} has an unsupported speedscope profile type "${profile.type}"`);
  }

  if (!stacks.length) throw new UsageError(`${source || 'profile'} contains no samples`);
  if (units.size > 1) throw new UsageError(`${source || 'profile'} mixes time-based and sample-based profiles; analyze them separately`);
  return {
    format: 'speedscope',
    unit: units.has('ms') ? 'ms' : 'samples',
    stacks,
    meta: { format: 'speedscope', sources: [source].filter(Boolean), samples: sampleCount, timed, wallMs },
  };
}

export function parseFolded(text, source = '') {
  const stacks = [];
  const interner = new Map();
  const refForName = (name) => {
    let ref = interner.get(name);
    if (!ref) {
      ref = { name, url: '', line: -1 };
      interner.set(name, ref);
    }
    return ref;
  };
  let skipped = 0;
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(.*\S)\s+([0-9]+(?:\.[0-9]+)?)$/.exec(line);
    if (!match) {
      skipped += 1;
      continue;
    }
    const weight = Number(match[2]);
    if (!Number.isFinite(weight) || weight <= 0) {
      skipped += 1;
      continue;
    }
    const names = match[1].split(';').map((part) => part.trim()).filter(Boolean);
    if (!names.length) {
      skipped += 1;
      continue;
    }
    stacks.push({
      frames: names.map(refForName),
      weight,
    });
  }
  if (!stacks.length) throw new UsageError(`${source || 'profile'} contains no "frame;frame count" folded stacks`);
  return {
    format: 'folded',
    unit: 'samples',
    stacks,
    meta: { format: 'folded', sources: [source].filter(Boolean), samples: stacks.length, skippedLines: skipped, timed: false },
  };
}

export function parseProfileText(text, source = '') {
  const trimmed = String(text).replace(/^\uFEFF/, '').trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let json;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new UsageError(`${source || 'profile'} is not valid JSON (${error.message})`);
    }
    if (json && Array.isArray(json.nodes)) return parseV8Profile(json, source);
    if (json && (Array.isArray(json.profiles) || json.shared || json.type === 'sampled' || json.type === 'evented')) {
      return parseSpeedscope(json, source);
    }
    throw new UsageError(`${source || 'profile'} is an unrecognised JSON profile: expected V8 nodes[], speedscope profiles[], or shared frames[]`);
  }
  return parseFolded(text, source);
}

export function parseProfileFile(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new UsageError(`cannot read ${filePath}: ${error.message}`);
  }
  return parseProfileText(text, filePath);
}

export function loadProfiles(filePaths) {
  if (!filePaths.length) throw new UsageError('no profile files given');
  const parts = filePaths.map((filePath) => parseProfileFile(filePath));
  if (parts.length === 1) return parts[0];
  const units = new Set(parts.map((part) => part.unit));
  if (units.size > 1) {
    throw new UsageError(`cannot merge profiles with different units (${[...units].join(', ')}): pass one kind of profile at a time`);
  }
  const timed = parts.every((part) => part.meta.timed === true);
  const stacks = [];
  let shift = 0;
  for (const part of parts) {
    let partEnd = 0;
    for (const stack of part.stacks) {
      if (timed) {
        stacks.push({ frames: stack.frames, weight: stack.weight, at: stack.at + shift });
        if (stack.at + stack.weight > partEnd) partEnd = stack.at + stack.weight;
      } else {
        stacks.push({ frames: stack.frames, weight: stack.weight });
      }
    }
    shift += partEnd;
  }
  const wallMs = parts.reduce((total, part) => total + (part.meta.wallMs || 0), 0);
  return {
    format: 'merged',
    unit: [...units][0],
    stacks,
    meta: {
      format: 'merged',
      sources: filePaths.slice(),
      wallMs,
      timed,
      parts: parts.map((part) => part.meta),
    },
  };
}
