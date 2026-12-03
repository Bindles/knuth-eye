import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.mjs';
import { compareProfiles, formatDiff } from '../src/compare.mjs';

function stack(name, weight) {
  return { frames: [{ name, url: `file:///C:/app/${name}.mjs`, line: 2 }], weight };
}

function profileOf(entries, unit = 'ms') {
  return analyze(entries, { unit, criticalPct: 3, coveragePct: 97 });
}

test('a frame that gains share is a regression and fails the check', () => {
  const baseline = profileOf([stack('alpha', 50), stack('beta', 50)]);
  const current = profileOf([stack('alpha', 90), stack('beta', 10)]);
  const diff = compareProfiles(current, baseline);
  assert.equal(diff.ok, false);
  assert.equal(diff.regressions.length, 1);
  assert.equal(diff.regressions[0].name, 'alpha');
  assert.ok(Math.abs(diff.regressions[0].deltaPp - 40) < 1e-9);
  assert.equal(diff.improvements.length, 1);
  assert.equal(diff.improvements[0].name, 'beta');
  const text = formatDiff(diff);
  assert.ok(text.includes('FAIL'));
  assert.ok(text.includes('alpha'));
});

test('an unchanged profile passes', () => {
  const baseline = profileOf([stack('alpha', 50), stack('beta', 50)]);
  const current = profileOf([stack('alpha', 50), stack('beta', 50)]);
  const diff = compareProfiles(current, baseline);
  assert.equal(diff.ok, true);
  assert.equal(diff.regressions.length, 0);
  assert.ok(formatDiff(diff).includes('PASS'));
});

test('a zero tolerance still ignores unchanged frames', () => {
  const baseline = profileOf([stack('alpha', 50), stack('beta', 50)]);
  const current = profileOf([stack('alpha', 50), stack('beta', 50)]);
  const diff = compareProfiles(current, baseline, { tolerancePp: 0 });
  assert.equal(diff.ok, true);
  assert.equal(diff.regressions.length, 0);
  assert.equal(diff.improvements.length, 0);
});

test('moves smaller than the tolerance are ignored', () => {
  const baseline = profileOf([stack('alpha', 50), stack('beta', 50)]);
  const current = profileOf([stack('alpha', 52), stack('beta', 48)]);
  const diff = compareProfiles(current, baseline, { tolerancePp: 3 });
  assert.equal(diff.ok, true);
  assert.equal(diff.regressions.length, 0);
});

test('tiny frames are ignored by the minimum share', () => {
  const baseline = profileOf([stack('alpha', 999), stack('needle', 1)]);
  const current = profileOf([stack('alpha', 990), stack('needle', 10)]);
  const diff = compareProfiles(current, baseline, { minSharePct: 5 });
  assert.equal(diff.ok, true);
  const needle = diff.movers.find((mover) => mover.name === 'needle');
  assert.ok(Math.abs(needle.deltaPp - 0.9) < 1e-9);
  assert.equal(diff.regressions.length, 0);
});

test('total code time growth fails the check unless disabled', () => {
  const baseline = profileOf([stack('alpha', 100)]);
  const current = profileOf([stack('alpha', 200)]);
  const strict = compareProfiles(current, baseline, { maxTotalIncreasePct: 25 });
  assert.equal(strict.totalRegression, true);
  assert.equal(strict.ok, false);
  assert.ok(formatDiff(strict).includes('total code time grew'));

  const disabled = compareProfiles(current, baseline, { maxTotalIncreasePct: 0 });
  assert.equal(disabled.totalRegression, false);
  assert.equal(disabled.ok, true);
});

test('a unit mismatch cannot compare totals but still compares shares', () => {
  const baseline = profileOf([stack('alpha', 50), stack('beta', 50)], 'ms');
  const current = profileOf([stack('alpha', 90), stack('beta', 10)], 'samples');
  const diff = compareProfiles(current, baseline, { maxTotalIncreasePct: 25 });
  assert.equal(diff.sameUnit, false);
  assert.equal(diff.totalDeltaPct, null);
  assert.equal(diff.totalRegression, false);
  assert.equal(diff.ok, false);
  assert.ok(formatDiff(diff).includes('different units'));
});
