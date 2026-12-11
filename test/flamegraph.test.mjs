import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.mjs';
import { renderFlamegraph } from '../src/flamegraph.mjs';
import { buildInsights } from '../src/insights.mjs';
import { columnWidth } from '../src/util.mjs';

const ref = (name, url = '', line = -1) => ({ name, url, line });

function stack(names, weight) {
  return { frames: names.map((name) => ref(name)), weight };
}

function profileOf(entries) {
  return analyze(entries, { unit: 'ms', criticalPct: 3, coveragePct: 97 });
}

function assertWellFormed(svg) {
  const withoutCdata = svg.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const tokens = withoutCdata.match(/<[^>]*>/g) ?? [];
  const open = [];
  for (const token of tokens) {
    if (token.startsWith('<?') || token.startsWith('<!')) continue;
    const match = /^<\/?([A-Za-z][\w:.-]*)/.exec(token);
    if (!match) continue;
    const name = match[1];
    if (token.startsWith('</')) {
      assert.equal(open.pop(), name, `unbalanced closing tag </${name}>`);
    } else if (!token.endsWith('/>')) {
      open.push(name);
    }
  }
  assert.deepEqual(open, [], 'every element is closed');
}

function demoAnalysis() {
  const entries = [
    stack(['main', 'alpha'], 60),
    stack(['main', 'beta'], 30),
    stack(['main', 'gamma'], 10),
  ];
  for (let index = 0; index < 100; index += 1) entries.push(stack(['main', `cold${index}`], 1));
  return profileOf(entries);
}

test('the flamegraph is well-formed SVG with bounds that match its viewBox', () => {
  const analysis = demoAnalysis();
  const svg = renderFlamegraph(analysis, { width: 900, subtitle: 'demo profile' });
  assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(svg.includes('<svg '));
  assert.ok(svg.endsWith('</svg>'));
  assertWellFormed(svg);

  const width = Number(/<svg[^>]* width="(\d+)"/.exec(svg)[1]);
  const height = Number(/<svg[^>]* height="(\d+)"/.exec(svg)[1]);
  const viewBox = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  assert.equal(width, 900);
  assert.equal(Number(viewBox[1]), width);
  assert.equal(Number(viewBox[2]), height);
  assert.equal(svg.includes('demo profile'), true);
});

test('critical frames are outlined and every critical frame is drawn', () => {
  const analysis = demoAnalysis();
  const svg = renderFlamegraph(analysis, { width: 1200 });
  const criticalCount = (svg.match(/data-critical="1"/g) ?? []).length;
  assert.equal(criticalCount, analysis.critical.length);
  assert.equal(analysis.critical.length, 4);
  assert.equal(svg.includes('stroke="#0b5cad"'), true);
  assert.equal(svg.includes('the critical 3%'), true);
  assert.equal(svg.includes('<g class="frame" data-name="alpha"'), true);
});

test('frame names are escaped in attributes, labels and tooltips', () => {
  const analysis = profileOf([stack(['odd<&>"name', 'leaf'], 10)]);
  const svg = renderFlamegraph(analysis, { width: 800 });
  assert.equal(svg.includes('odd<&>'), false);
  assert.equal(svg.includes('odd&lt;&amp;&gt;&quot;name'), true);
  assertWellFormed(svg);
});

test('wide glyphs are truncated to the frame width', () => {
  const entries = [];
  for (let index = 0; index < 14; index += 1) entries.push(stack([`漢字フレーム${index}かな文字`], 1));
  const analysis = profileOf(entries);
  const svg = renderFlamegraph(analysis, { width: 640 });
  const groups = svg.split('<g class="frame"').slice(1);
  let checked = 0;
  for (const group of groups) {
    const rect = /width="([\d.]+)"/.exec(group);
    const label = /<text class="label[^"]*"[^>]*>([^<]*)<\/text>/.exec(group);
    if (!rect || !label) continue;
    const available = Math.floor((Number(rect[1]) - 8) / 6.6);
    assert.ok(columnWidth(label[1]) <= Math.max(available, 4), 'the label fits its frame');
    checked += 1;
  }
  assert.ok(checked > 0, 'labels were rendered');
});

test('width is clamped to a usable range', () => {
  const analysis = demoAnalysis();
  const narrow = renderFlamegraph(analysis, { width: 100 });
  const wide = renderFlamegraph(analysis, { width: 99999 });
  assert.equal(/<svg[^>]* width="(\d+)"/.exec(narrow)[1], '480');
  assert.equal(/<svg[^>]* width="(\d+)"/.exec(wide)[1], '8000');
});

test('the static graph adds a timeline strip and kind data', () => {
  const entries = [stack(['main', 'hot'], 80), stack(['main', 'cold'], 20)];
  entries[0].at = 0;
  entries[1].at = 80;
  const analysis = profileOf(entries);
  const insights = buildInsights(analysis, { wallMs: 100 });
  const svg = renderFlamegraph(analysis, { width: 1200, insights });
  assert.ok(svg.includes('timeline  -  48 buckets'));
  assert.ok(svg.includes('data-kind="unknown"'));
  assert.ok(svg.includes('hot lines'));
  assertWellFormed(svg);
});

test('the graph mentions idle exclusions, the coverage set and the quote', () => {
  const analysis = profileOf([stack(['(idle)'], 5), stack(['main', 'work'], 100)]);
  const svg = renderFlamegraph(analysis, { width: 1200 });
  assert.equal(svg.includes('idle samples excluded'), true);
  assert.equal(svg.includes('Knuth'), true);
  assert.equal(svg.includes('covering 97% takes'), true);
});
