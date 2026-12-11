import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadProfiles,
  parseFolded,
  parseProfileText,
  parseSpeedscope,
  parseV8Profile,
} from '../src/formats.mjs';

test('folded stacks parse counts, skip comments and report bad lines', () => {
  const text = ['# collapsed by hand', '', 'main;parse;tokenize 12', 'main;parse\t7', 'bogus line', 'zero;weight 0'].join('\n');
  const parsed = parseFolded(text, 'sample.folded');
  assert.equal(parsed.format, 'folded');
  assert.equal(parsed.unit, 'samples');
  assert.equal(parsed.stacks.length, 2);
  assert.deepEqual(parsed.stacks[0].frames.map((frame) => frame.name), ['main', 'parse', 'tokenize']);
  assert.equal(parsed.stacks[0].weight, 12);
  assert.equal(parsed.stacks[1].weight, 7);
  assert.equal(parsed.meta.skippedLines, 2);
});

test('V8 profiles use samples and timeDeltas, and skip the root frame', () => {
  const profile = {
    startTime: 0,
    endTime: 4000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2, 5] },
      { id: 2, callFrame: { functionName: 'main', url: 'file:///C:/repo/a.mjs', lineNumber: 9 }, children: [3, 4], hitCount: 0 },
      { id: 3, callFrame: { functionName: 'hot', url: 'file:///C:/repo/a.mjs', lineNumber: 12 }, hitCount: 2 },
      { id: 4, callFrame: { functionName: 'warm', url: 'file:///C:/repo/a.mjs', lineNumber: 14 }, hitCount: 1 },
      { id: 5, callFrame: { functionName: '(idle)', url: '', lineNumber: -1 }, hitCount: 1 },
    ],
    samples: [3, 3, 4, 5],
    timeDeltas: [0, 2000, 1000, 500],
  };
  const parsed = parseV8Profile(profile, 'profile.cpuprofile');
  assert.equal(parsed.unit, 'ms');
  assert.equal(parsed.stacks.length, 3, 'the zero-weight first sample is skipped');
  assert.deepEqual(parsed.stacks[0].frames.map((frame) => frame.name), ['main', 'hot']);
  assert.equal(parsed.stacks[0].weight, 2);
  assert.equal(parsed.stacks[0].at, 0);
  assert.equal(parsed.stacks[1].weight, 1);
  assert.equal(parsed.stacks[1].at, 2);
  assert.equal(parsed.stacks[2].at, 3);
  assert.equal(parsed.meta.timed, true);
  assert.deepEqual(parsed.stacks[2].frames, [
    { name: '(idle)', url: '', line: -1 },
  ]);
  assert.equal(parsed.meta.samples, 4);
});

test('V8 sample times keep advancing across stacks that cannot be resolved', () => {
  const profile = {
    startTime: 0,
    endTime: 2000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2] },
      { id: 2, callFrame: { functionName: 'work', url: 'file:///a.mjs', lineNumber: 0 }, hitCount: 1 },
    ],
    samples: [99, 2],
    timeDeltas: [1000, 1000],
  };
  const parsed = parseV8Profile(profile, 'gap.cpuprofile');
  assert.equal(parsed.stacks.length, 1);
  assert.equal(parsed.stacks[0].at, 1, 'the unresolved sample still consumed its interval');
});

test('V8 profiles without a samples array fall back to hitCount weights', () => {
  const profile = {
    startTime: 0,
    endTime: 3000,
    nodes: [
      { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2] },
      { id: 2, callFrame: { functionName: 'only', url: 'file:///C:/a.mjs', lineNumber: 0 }, hitCount: 3 },
    ],
  };
  const parsed = parseV8Profile(profile, 'hits.cpuprofile');
  assert.equal(parsed.stacks.length, 1);
  assert.equal(parsed.stacks[0].weight, 3);
  assert.equal(parsed.meta.estimated, true);
  assert.equal(parsed.meta.wallMs, 3);
});

test('speedscope sampled profiles convert units and read shared frames', () => {
  const profile = {
    shared: {
      frames: [
        { name: 'main', file: 'file:///C:/b.mjs', line: 2 },
        { name: 'leaf', file: 'file:///C:/b.mjs', line: 8 },
      ],
    },
    profiles: [
      {
        type: 'sampled',
        unit: 'microseconds',
        startValue: 0,
        endValue: 1000,
        samples: [[0, 1], [0]],
        weights: [300, 200],
      },
    ],
  };
  const parsed = parseSpeedscope(profile, 'speed.json');
  assert.equal(parsed.unit, 'ms');
  assert.equal(parsed.stacks.length, 2);
  assert.equal(parsed.stacks[0].weight, 0.3);
  assert.equal(parsed.stacks[0].frames[1].name, 'leaf');
  assert.equal(parsed.stacks[0].at, 0);
  assert.equal(parsed.stacks[1].weight, 0.2);
  assert.equal(parsed.stacks[1].at, 0.3);
  assert.equal(parsed.meta.timed, true);
  assert.equal(parsed.meta.wallMs, 1);
});

test('speedscope evented profiles turn open/close events into stacks', () => {
  const profile = {
    shared: { frames: [{ name: 'main' }, { name: 'work' }] },
    profiles: [
      {
        type: 'evented',
        unit: 'milliseconds',
        events: [
          { type: 'O', at: 0, frame: 0 },
          { type: 'O', at: 10, frame: 1 },
          { type: 'C', at: 25, frame: 1 },
          { type: 'C', at: 40, frame: 0 },
        ],
      },
    ],
  };
  const parsed = parseSpeedscope(profile, 'events.json');
  assert.equal(parsed.unit, 'ms');
  assert.equal(parsed.stacks.length, 3);
  assert.deepEqual(parsed.stacks[0].frames.map((frame) => frame.name), ['main']);
  assert.equal(parsed.stacks[0].weight, 10);
  assert.deepEqual(parsed.stacks[1].frames.map((frame) => frame.name), ['main', 'work']);
  assert.equal(parsed.stacks[1].weight, 15);
  assert.equal(parsed.stacks[1].at, 10);
  assert.deepEqual(parsed.stacks[2].frames.map((frame) => frame.name), ['main']);
  assert.equal(parsed.stacks[2].weight, 15);
  assert.equal(parsed.stacks[2].at, 25);
  assert.equal(parsed.meta.timed, true);
  assert.equal(parsed.meta.wallMs, 40);
});

test('profile text is detected from its content', () => {
  const v8 = parseProfileText(JSON.stringify({
    nodes: [{ id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2] }, { id: 2, callFrame: { functionName: 'f', url: 'file:///a.mjs', lineNumber: 0 }, hitCount: 1 }],
    startTime: 0,
    endTime: 1000,
  }), 'x.txt');
  assert.equal(v8.format, 'v8');

  const folded = parseProfileText('a;b 1\n', 'x.txt');
  assert.equal(folded.format, 'folded');

  assert.throws(() => parseProfileText('{"hello":true}', 'x.json'), /unrecognised JSON profile/);
  assert.throws(() => parseProfileText('{"nodes":', 'x.json'), /not valid JSON/);
});

test('merging profiles requires one unit', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'knuth-eye-formats-'));
  const foldedFile = path.join(directory, 'a.folded');
  const v8File = path.join(directory, 'b.cpuprofile');
  fs.writeFileSync(foldedFile, 'a;b 5\n', 'utf8');
  fs.writeFileSync(
    v8File,
    JSON.stringify({
      nodes: [
        { id: 1, callFrame: { functionName: '(root)', url: '', lineNumber: -1 }, children: [2] },
        { id: 2, callFrame: { functionName: 'b', url: 'file:///b.mjs', lineNumber: 0 }, hitCount: 1 },
      ],
      startTime: 0,
      endTime: 1000,
    }),
    'utf8',
  );
  assert.throws(() => loadProfiles([foldedFile, v8File]), /different units/);

  const sameKind = loadProfiles([foldedFile, foldedFile]);
  assert.equal(sameKind.format, 'merged');
  assert.equal(sameKind.unit, 'samples');
  assert.equal(sameKind.stacks.length, 2);
  fs.rmSync(directory, { recursive: true, force: true });
});
