import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.mjs';
import { buildInsights, insightsJson } from '../src/insights.mjs';

const ref = (name, url = '', line = -1) => ({ name, url, line });
const stack = (frames, weight, at) => ({
  frames: frames.map((frame) => (typeof frame === 'string' ? ref(frame) : frame)),
  weight,
  at,
});

function demoAnalysis() {
  return analyze(
    [
      stack([ref('main', 'file:///C:/app/src/main.mjs', 1), ref('hot', 'file:///C:/app/src/hot.mjs', 10)], 60, 0),
      stack([ref('main', 'file:///C:/app/src/main.mjs', 1), ref('warm', 'file:///C:/app/src/hot.mjs', 20)], 30, 60),
      stack([ref('dep', 'file:///C:/app/node_modules/left-pad/index.js', 3)], 10, 90),
    ],
    { unit: 'ms', criticalPct: 50, coveragePct: 97 },
  );
}

test('insights roll up files, directories and hot lines', () => {
  const analysis = demoAnalysis();
  const insights = buildInsights(analysis, { wallMs: 100, format: 'v8' });
  assert.equal(insights.counts.files, 2);
  assert.equal(insights.counts.directories, 2);
  assert.equal(insights.files[0].label, 'src/hot.mjs');
  assert.equal(insights.files[0].sharePct, 90);
  assert.equal(insights.files[0].criticalFrames, 2);
  assert.equal(insights.directories[0].name, 'app/src');
  assert.equal(insights.directories[0].kind, 'project');
  assert.equal(insights.directories.find((entry) => entry.kind === 'dependency').name, 'left-pad');
  assert.deepEqual(
    insights.sites.map((site) => site.frame),
    ['hot', 'warm', 'dep'],
  );
  assert.equal(insights.sites[0].site, 'hot.mjs:11');
  assert.equal(insights.sites[0].critical, true);
  assert.equal(insights.sites[2].critical, false);
  assert.equal(insights.inclusive[0].name, 'main');
  assert.equal(insights.inclusive[0].sharePct, 90);
  assert.equal(insights.inclusive[1].name, 'hot');
  assert.equal(insights.inclusive[1].sharePct, 60);
});

test('timeline buckets cover the sampled span and find the hottest window', () => {
  const analysis = demoAnalysis();
  const insights = buildInsights(analysis, { wallMs: 100 });
  assert.ok(insights.timeline);
  assert.equal(insights.timeline.buckets.length, 48);
  assert.equal(insights.timeline.durationMs, 100);
  const total = insights.timeline.buckets.reduce((sum, bucket) => sum + bucket.sharePct, 0);
  assert.ok(Math.abs(total - 100) < 0.01, `bucket shares add up to 100 (${total})`);
  assert.equal(insights.timeline.hot.sharePct, 60);
  assert.equal(insights.timeline.hot.startPct, 0);
});

test('depth, tree shape and recursion are measured, not guessed', () => {
  const analysis = analyze(
    [
      stack([ref('a'), ref('b'), ref('a'), ref('leaf')], 10, 0),
      stack([ref('a'), ref('leaf')], 10, 10),
    ],
    { unit: 'ms' },
  );
  const insights = buildInsights(analysis, { wallMs: 20 });
  assert.equal(insights.depth.max, 4);
  assert.equal(insights.depth.mean, 3);
  assert.deepEqual(
    insights.depth.histogram.map((bin) => bin.depth),
    [1, 2, 3, 4],
  );
  assert.equal(insights.depth.histogram.find((bin) => bin.depth === 2).sharePct, 50);
  assert.equal(insights.depth.histogram.find((bin) => bin.depth === 4).sharePct, 50);
  assert.equal(insights.recursion.stacks, 1);
  assert.equal(insights.recursion.maxRepeat, 2);
  assert.equal(insights.tree.nodes, 5);
  assert.equal(insights.tree.leaves, 2);
  assert.equal(insights.tree.maxChildren, 2);
});

test('a sample-weighted profile has no timeline and says so', () => {
  const analysis = analyze([stack(['hot'], 10), stack(['cold'], 5)], { unit: 'samples' });
  const insights = buildInsights(analysis, {});
  assert.equal(insights.timeline, null);
  assert.equal(insights.sampling.intervalMs, null);
  const notes = insights.quality.notes.map((note) => note.text).join(' ');
  assert.match(notes, /sample-weighted profile/);
  assert.match(notes, /no timeline/);
});

test('quality notices missing sources and runtime overhead', () => {
  const analysis = analyze(
    [
      stack([ref('mystery')], 50),
      stack([ref('gc', 'node:internal/gc', 1)], 50),
    ],
    { unit: 'ms' },
  );
  const insights = buildInsights(analysis, {});
  assert.equal(insights.quality.metadataPct, 50);
  assert.equal(insights.quality.unknownPct, 50);
  assert.equal(insights.quality.runtimePct, 50);
  const levels = insights.quality.notes.map((note) => note.level);
  assert.ok(levels.includes('warn'));
  assert.ok(insights.quality.score < 100);
});

test('the JSON projection keeps the documented insight shape', () => {
  const insights = buildInsights(demoAnalysis(), { wallMs: 100 });
  const json = insightsJson(insights);
  for (const key of ['counts', 'quality', 'timeline', 'files', 'directories', 'hotSites', 'inclusive', 'depth', 'tree', 'recursion']) {
    assert.ok(key in json, `${key} is present`);
  }
  assert.equal(json.counts.files, 2);
  assert.equal(json.quality.samplingIntervalMs, 30);
  assert.equal(json.files[0].sharePct, 90);
  assert.equal(json.timeline.buckets.length, 48);
  assert.equal(json.depth.max, 2);
});
