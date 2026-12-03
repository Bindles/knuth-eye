import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, knuthVerdict } from '../src/analysis.mjs';

const ref = (name, url = '', line = -1) => ({ name, url, line });

function stack(names, weight) {
  return { frames: names.map((entry) => (typeof entry === 'string' ? ref(entry) : entry)), weight };
}

test('mixed source attribution separates unknown frames from code', () => {
  // self time lands on leaves: one leaf has a source site, the other has none.
  const stacks = [stack([ref('codeA', 'file:///a.mjs', 1)], 50), stack([ref('mystery')], 50)];
  const analysis = analyze(stacks, { criticalPct: 60 });
  assert.equal(analysis.critical.length, 2);
  assert.equal(analysis.criticalAttributablePct, 50, 'half of the critical time is code');
  assert.equal(analysis.criticalUnknownPct, 50, 'the other half has no source metadata');

  const allUnknown = analyze([stack([ref('mystery')], 10)]);
  assert.equal(allUnknown.criticalAttributablePct, null);
  assert.equal(allUnknown.criticalUnknownPct, 100);
});

function runOf(frames, weight) {
  return stack(frames, weight);
}

function profileOf(entries) {
  return analyze(entries, { unit: 'ms', criticalPct: 3, coveragePct: 97 });
}

test('the critical 3% picks the slowest code by self time', () => {
  const entries = [
    runOf(['main', 'alpha'], 500),
    runOf(['main', 'beta'], 300),
    runOf(['main', 'gamma'], 200),
  ];
  for (let index = 0; index < 97; index += 1) entries.push(runOf(['main', `tail${index}`], 10));

  const analysis = profileOf(entries);
  assert.equal(analysis.frameCount, 100);
  assert.equal(analysis.critical.length, 3);
  assert.deepEqual(analysis.critical.map((frame) => frame.name), ['alpha', 'beta', 'gamma']);
  assert.ok(Math.abs(analysis.criticalTimePct - (1000 / 1970) * 100) < 1e-9);
  assert.equal(analysis.frames.at(-1).name.startsWith('tail'), true);
  assert.equal(analysis.critical.at(0).critical, true);
  assert.equal(analysis.critical.at(1).cumulativePct > analysis.critical.at(0).cumulativePct, true);
});

test('only frames with self time are candidates for the critical set', () => {
  const entries = [runOf(['container', 'leaf'], 10), runOf(['other'], 10)];
  const analysis = profileOf(entries);
  assert.deepEqual(analysis.frames.map((frame) => frame.name).sort(), ['leaf', 'other']);
  assert.equal(analysis.frames.find((frame) => frame.name === 'container'), undefined);
});

test('the coverage set is the smallest prefix covering the target', () => {
  const entries = [runOf(['dominant'], 96)];
  for (let index = 0; index < 4; index += 1) entries.push(runOf([`cold${index}`], 1));
  const analysis = profileOf(entries);
  assert.equal(analysis.frameCount, 5);
  assert.equal(analysis.critical.length, 1);
  assert.deepEqual(analysis.knuth.map((frame) => frame.name), ['dominant', 'cold0']);
  assert.ok(Math.abs(analysis.knuthTimePct - 97) < 1e-9);
  assert.ok(Math.abs(analysis.knuthFramePct - 40) < 1e-9);
});

test('idle samples are excluded by default and counted when asked for', () => {
  const entries = [runOf(['(idle)'], 100), stack(['work'], 300)];
  const excluded = profileOf(entries);
  assert.equal(excluded.total, 300);
  assert.equal(excluded.excluded.idleCount, 1);
  assert.equal(excluded.excluded.idleWeight, 100);
  assert.equal(excluded.frames.some((frame) => frame.name === '(idle)'), false);

  const included = analyze(entries, { unit: 'ms', includeIdle: true });
  assert.equal(included.total, 400);
  const idle = included.frames.find((frame) => frame.name === '(idle)');
  assert.equal(idle.kind, 'runtime');
});

test('node internals collapse into one runtime frame', () => {
  const entries = [
    {
      frames: [
        ref('runTests', 'file:///C:/demo/test/run.mjs', 10),
        ref('compileForInternalLoader', 'node:internal/bootstrap/realm', 424),
        ref('finalizeResolution', 'node:internal/modules/esm/resolve', 194),
      ],
      weight: 100,
    },
  ];
  const collapsed = profileOf(entries);
  const internals = collapsed.frames.find((frame) => frame.name === '(node internals)');
  assert.ok(internals);
  assert.equal(internals.kind, 'runtime');
  assert.equal(internals.self, 100);
  assert.equal(collapsed.maxDepth, 2);
  assert.equal(collapsed.frames.length, 1);
  assert.equal(collapsed.critical[0].name, '(node internals)');

  const kept = analyze(entries, { unit: 'ms', collapseInternals: false });
  assert.ok(kept.frames.find((frame) => frame.name === 'finalizeResolution'));
});

test('custom collapse patterns merge matching frames', () => {
  const entries = [
    {
      frames: [
        ref('loadLegacy', 'file:///C:/app/src/legacy/loader.js', 4),
        ref('parseLegacy', 'file:///C:/app/src/legacy/parser.js', 9),
      ],
      weight: 10,
    },
    { frames: [ref('parseLegacy', 'file:///C:/app/src/legacy/parser.js', 9)], weight: 5 },
  ];
  const analysis = analyze(entries, { unit: 'ms', collapsePattern: 'legacy' });
  assert.deepEqual(analysis.frames.map((frame) => frame.name), ['(collapsed)']);
  assert.equal(analysis.frames[0].self, 15);
});

test('site is attributed to the leaf and formatted with a 1-based line', () => {
  const entries = [
    {
      frames: [
        { name: 'main', url: 'file:///C:/repo/src/x.mjs', line: 10 },
        { name: 'hot', url: 'file:///C:/repo/src/x.mjs', line: 41 },
      ],
      weight: 10,
    },
  ];
  const analysis = profileOf(entries);
  const hot = analysis.frames.find((frame) => frame.name === 'hot');
  assert.equal(hot.site.label, 'x.mjs:42');
  assert.equal(analysis.frames.find((frame) => frame.name === 'main'), undefined);
});

test('consecutive frames with the same name merge', () => {
  const analysis = profileOf([stack(['recur', 'recur', 'leaf'], 10), stack(['leaf'], 5)]);
  assert.equal(analysis.maxDepth, 2);
  assert.equal(analysis.frames.find((frame) => frame.name === 'leaf').self, 15);
  assert.equal(analysis.frames.find((frame) => frame.name === 'recur'), undefined);
});

test('slowest stacks are deduplicated and sorted by weight', () => {
  const analysis = profileOf([
    stack(['main', 'a'], 10),
    stack(['main', 'a'], 10),
    stack(['main', 'b'], 30),
    stack(['main', 'c'], 20),
  ]);
  assert.equal(analysis.stacks.length, 3);
  assert.deepEqual(analysis.stacks.map((entry) => entry.frames.join('>')), ['main>b', 'main>c', 'main>a']);
  assert.equal(analysis.exportStacks.length, 4);
});

test('verdicts cover confirmed, mostly, split and diffuse', () => {
  const confirmed = profileOf([stack(['allOfIt'], 100)]);
  assert.equal(knuthVerdict(confirmed).code, 'confirmed');

  const mostlyEntries = [stack(['hot1'], 450), stack(['hot2'], 450)];
  for (let index = 0; index < 98; index += 1) mostlyEntries.push(stack([`cold${index}`], 1));
  const mostly = profileOf(mostlyEntries);
  assert.equal(knuthVerdict(mostly).code, 'mostly');

  const splitEntries = [stack(['hot1'], 60), stack(['hot2'], 40), stack(['hot3'], 20)];
  for (let index = 0; index < 97; index += 1) splitEntries.push(stack([`cold${index}`], 1));
  const split = profileOf(splitEntries);
  assert.equal(knuthVerdict(split).code, 'split');

  const diffuseEntries = [];
  for (let index = 0; index < 100; index += 1) diffuseEntries.push(stack([`even${index}`], 1));
  const diffuse = profileOf(diffuseEntries);
  assert.equal(knuthVerdict(diffuse).code, 'diffuse');
});

test('a profile without measurable samples is rejected', () => {
  assert.throws(() => profileOf([stack(['(idle)'], 10)]), /no measurable samples/);
  assert.throws(() => analyze([stack(['a'], 0)], {}), /no measurable samples/);
});
