import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.mjs';
import { buildInsights } from '../src/insights.mjs';
import { htmlReport } from '../src/html.mjs';

const ref = (name) => ({ name, url: '', line: -1 });
const stack = (names, weight) => ({ frames: names.map(ref), weight });

function render(stacks, options = {}) {
  const analysis = analyze(stacks, { unit: 'ms', criticalPct: 3, coveragePct: 97, ...options });
  const insights = buildInsights(analysis, {});
  const html = htmlReport(
    analysis,
    { sourceLabel: 'test profile', formatLabel: 'V8 cpuprofile', note: null },
    { insights, reportJson: { schema: 'knuth-eye/report/1' }, top: 10 },
  );
  return { analysis, insights, html };
}

function payload(html, id) {
  const match = new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`).exec(html);
  assert.ok(match, `${id} payload exists`);
  return JSON.parse(match[1]);
}

test('the atlas is a self-contained shell with embedded graph and report data', () => {
  const { html } = render([stack(['main', 'hot'], 80), stack(['main', 'cold'], 20)]);
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('Where the time went'));
  assert.ok(html.includes('Download JSON'));
  assert.equal(html.includes('<script src='), false, 'no external scripts');
  assert.equal(html.includes('<link rel="stylesheet"'), false, 'no external styles');

  const data = payload(html, 'knuth-data');
  assert.equal(data.tree.names[data.tree.root[0]], 'all');
  assert.equal(data.tree.root[2], 100);
  assert.equal(data.pruned.nodes, 0);
  assert.equal(data.total, 100);
  assert.ok(data.critical.includes('hot'));
  assert.deepEqual(data.summaryRows[0], ['80.0 ms', '80.0%', 'hot', '-']);

  const report = payload(html, 'report-data');
  assert.equal(report.schema, 'knuth-eye/report/1');
});

test('sub-0.005% subtrees are grouped but critical frames are kept', () => {
  const stacks = [stack(['hot'], 1000000)];
  for (let index = 0; index < 1000; index += 1) stacks.push(stack([`tinyParent${index}`, `tiny${index}`], 1));
  const { analysis, html } = render(stacks, { criticalPct: 1 });
  const data = payload(html, 'knuth-data');

  assert.ok(data.pruned.nodes > 0, 'tiny nodes are folded');
  assert.equal(data.pruned.groups, 1);
  assert.ok(data.tree.names.some((name) => name.includes('smaller frames')));
  assert.ok(html.includes('tiny call-tree nodes folded'));

  const criticalTiny = analysis.critical.find((frame) => frame.name !== 'hot');
  assert.ok(criticalTiny, 'the critical set includes a tiny frame');
  assert.ok(data.tree.names.includes(criticalTiny.name), 'a critical frame is never folded');
  assert.ok(
    data.tree.names.includes(`tinyParent${criticalTiny.name.slice('tiny'.length)}`),
    'the ancestors of a critical frame are never folded either',
  );
});
