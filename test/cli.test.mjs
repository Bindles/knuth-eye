import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const bin = path.join(root, 'bin', 'knuth-eye.mjs');

function tempDir(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'knuth-eye-cli-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120000,
    ...options,
  });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readZipEntries(buffer) {
  let end = -1;
  for (let index = buffer.length - 22; index >= 0; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      end = index;
      break;
    }
  }
  assert.ok(end >= 0, 'zip has an end-of-central-directory record');
  const count = buffer.readUInt16LE(end + 10);
  let cursor = buffer.readUInt32LE(end + 16);
  const entries = [];
  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50);
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const payload = buffer.subarray(start, start + compressedSize);
    const data = method === 8 ? inflateRawSync(payload) : payload;
    assert.equal(data.length, size, `${name} unpacks to its recorded size`);
    entries.push({ name, data });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

test('demo writes every artifact and a sane analysis', (t) => {
  const out = path.join(tempDir(t), 'demo-out');
  const result = runCli(['demo', '-o', out, '--quiet']);
  assert.equal(result.status, 0, result.stderr);

  for (const name of ['demo.cpuprofile', 'flamegraph.svg', 'report.html', 'report.md', 'report.json', 'flamegraph.folded', 'speedscope.json']) {
    assert.ok(fs.existsSync(path.join(out, name)), `${name} exists`);
  }

  const report = readJson(path.join(out, 'report.json'));
  assert.equal(report.schema, 'knuth-eye/report/1');
  assert.equal(report.tool.name, 'knuth-eye');
  assert.equal(report.profile.unit, 'ms');
  assert.equal(report.profile.codeFrames, 125);
  assert.equal(report.knuth.criticalFrames, 4);
  assert.equal(report.critical.length, 4);
  assert.deepEqual(
    report.critical.map((frame) => frame.name).sort(),
    ['deepEqual', 'normalizeFixtures', 'parseSnapshot', 'renderMarkup'],
  );
  assert.equal(report.knuth.criticalTimePct > 80, true);
  assert.equal(report.knuth.verdict, 'mostly');
  assert.equal(report.profile.excluded.idleSamples, 25);
  assert.ok(report.coverage.length >= report.knuth.criticalFrames);
  assert.equal(report.artifacts.svg, 'flamegraph.svg');
  assert.equal(report.artifacts.html, 'report.html');
  assert.equal(report.artifacts.json, 'report.json');
  assert.equal(report.artifacts.bundle, null);
  assert.equal(report.artifacts.directory, '.');
  assert.deepEqual(report.meta.files, ['demo.cpuprofile']);
  assert.ok(fs.existsSync(path.join(out, report.artifacts.speedscope)));

  assert.equal(report.insights.counts.files, 125);
  assert.equal(report.insights.files[0].label, 'helpers/fixtures.mjs');
  assert.equal(report.insights.files[0].sharePct, 30.921);
  assert.equal(report.insights.directories[0].name, 'test/helpers');
  assert.equal(report.insights.hotSites[0].frame, 'normalizeFixtures');
  assert.equal(report.insights.hotSites[0].site, 'fixtures.mjs:118');
  assert.equal(report.insights.inclusive[0].sharePct, 100);
  assert.equal(report.insights.depth.median, 3);
  assert.equal(report.insights.tree.nodes, 133);
  assert.equal(report.insights.recursion.stacks, 0);
  assert.equal(report.insights.quality.grade, 'excellent');
  assert.equal(report.insights.timeline.buckets.length, 48);
  assert.equal(report.insights.timeline.durationMs > 4000, true);

  const html = fs.readFileSync(path.join(out, 'report.html'), 'utf8');
  assert.ok(html.includes('id="knuth-data"'));
  assert.ok(html.includes('id="report-data"'));
  assert.ok(html.includes('Where the time went'));
  assert.ok(html.includes('Full profile'));
  assert.ok(html.includes('Timeline'));
  assert.ok(html.includes('Download JSON'));
  assert.equal(html.includes('<script src='), false, 'the report loads no external scripts');
  assert.equal(html.includes('<link rel="stylesheet"'), false, 'the report loads no external styles');

  const svg = fs.readFileSync(path.join(out, 'flamegraph.svg'), 'utf8');
  assert.ok(svg.includes('<svg '));
  assert.ok(svg.includes('data-critical="1"'));

  const folded = fs.readFileSync(path.join(out, 'flamegraph.folded'), 'utf8').trim().split('\n');
  assert.ok(folded.length > 10);
  assert.ok(folded.every((line) => / \d+$/.test(line)));

  const speedscope = readJson(path.join(out, 'speedscope.json'));
  assert.equal(speedscope.profiles[0].unit, 'microseconds');
  assert.equal(speedscope.profiles[0].samples.length, speedscope.profiles[0].weights.length);
  assert.ok(speedscope.profiles[0].frames === undefined);
  assert.ok(speedscope.shared.frames.length > 0);
});

test('--bundle packs every artifact into a deterministic archive', (t) => {
  const out = path.join(tempDir(t), 'bundle-out');
  const first = runCli(['demo', '-o', out, '--quiet', '--bundle']);
  assert.equal(first.status, 0, first.stderr);

  const report = readJson(path.join(out, 'report.json'));
  assert.equal(report.artifacts.bundle, 'knuth-eye-profile.zip');
  const zipFile = path.join(out, 'knuth-eye-profile.zip');
  const bytes = fs.readFileSync(zipFile);
  const entries = readZipEntries(bytes);
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ['flamegraph.svg', 'report.html', 'report.md', 'report.json', 'flamegraph.folded', 'speedscope.json', 'manifest.json'],
  );
  const manifest = JSON.parse(entries.find((entry) => entry.name === 'manifest.json').data.toString('utf8'));
  assert.equal(manifest.schema, 'knuth-eye/bundle/1');
  assert.equal(manifest.tool.version, '0.2.0');
  assert.equal(manifest.knuth.verdict, 'mostly');
  assert.equal(manifest.files.length, 6);
  assert.equal(manifest.files.every((file) => /^[0-9a-f]{64}$/.test(file.sha256)), true);

  const reportEntry = entries.find((entry) => entry.name === 'report.json').data.toString('utf8');
  assert.equal(reportEntry, fs.readFileSync(path.join(out, 'report.json'), 'utf8'));

  const second = runCli(['demo', '-o', out, '--quiet', '--bundle']);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual(fs.readFileSync(zipFile), bytes, 'the same inputs produce the same zip bytes');
});

test('analyze emits JSON and expands globs', (t) => {
  const out = path.join(tempDir(t), 'demo-out');
  assert.equal(runCli(['demo', '-o', out, '--quiet']).status, 0);

  const result = runCli(['analyze', path.join(out, '*.cpuprofile'), '--json']);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.profile.codeFrames, 125);
  assert.equal(report.critical.length, 4);
  assert.equal(report.meta.format, 'V8 cpuprofile');
  assert.equal(report.warmStacks.length > 0, true);
});

test('analyze prints the report and rejects bad usage', (t) => {
  const directory = tempDir(t);
  const out = path.join(directory, 'demo-out');
  assert.equal(runCli(['demo', '-o', out, '--quiet']).status, 0);

  const printed = runCli(['analyze', path.join(out, 'demo.cpuprofile'), '-o', path.join(out, 'again')]);
  assert.equal(printed.status, 0, printed.stderr);
  assert.ok(printed.stdout.includes('THE CRITICAL 3%'));
  assert.ok(printed.stdout.includes('KNOTH CHECK'));
  assert.ok(printed.stdout.includes('artifacts'));

  const foldedFile = path.join(directory, 'plain.folded');
  fs.writeFileSync(foldedFile, 'main;alpha 50\nmain;beta 50\n', 'utf8');
  const folded = runCli(['analyze', foldedFile, '-o', path.join(directory, 'folded-out')]);
  assert.equal(folded.status, 0, folded.stderr);
  assert.ok(folded.stdout.includes('no source metadata'));
  assert.ok(folded.stdout.includes('samples'));
  assert.ok(folded.stdout.includes('read the verdict as indicative'));

  const foldedJson = JSON.parse(runCli(['analyze', foldedFile, '--json']).stdout);
  assert.equal(foldedJson.knuth.criticalAttributablePct, null);
  assert.equal(foldedJson.knuth.verdict, 'diffuse');
  assert.ok(foldedJson.knuth.caveat.includes('only 2 code frames'));

  const custom = runCli(['analyze', path.join(out, 'demo.cpuprofile'), '--critical', '5', '--coverage', '50', '-o', path.join(directory, 'custom-out')]);
  assert.equal(custom.status, 0, custom.stderr);
  assert.ok(custom.stdout.includes('"50% of the time in 5% of the code"'));
  assert.equal(custom.stdout.includes('97/3 rule holds'), false);
  assert.equal(custom.stdout.includes('"97% of the time lives in 3% of the code"'), false);

  const customJson = JSON.parse(
    runCli(['analyze', path.join(out, 'demo.cpuprofile'), '--critical', '5', '--coverage', '50', '--json']).stdout,
  );
  assert.equal(customJson.knuth.model, '50% of the time in 5% of the code');
  assert.equal(customJson.artifacts.svg, 'flamegraph.svg');

  const customTop = runCli([
    'analyze',
    path.join(out, 'demo.cpuprofile'),
    '--top',
    '2',
    '-o',
    path.join(directory, 'top-out'),
  ]);
  assert.equal(customTop.status, 0, customTop.stderr);
  const topMarkdown = fs.readFileSync(path.join(directory, 'top-out', 'report.md'), 'utf8');
  assert.ok(topMarkdown.includes('2 more critical frames are in report.html and report.json'));
  const topHtml = fs.readFileSync(path.join(directory, 'top-out', 'report.html'), 'utf8');
  assert.ok(topHtml.includes('Showing the top 2; all 4 are in report.json'));

  assert.equal(runCli(['analyze']).status, 2);
  assert.equal(runCli(['analyze', '--bogus', 'x']).status, 2);
  assert.equal(runCli(['analyze', 'no-such-file.cpuprofile']).status, 2);
  assert.equal(runCli(['--version']).stdout.trim(), '0.2.0');
  assert.equal(runCli(['check', '--version']).stdout.trim(), '0.2.0');
  assert.equal(runCli(['help']).status, 0);
});

test('run profiles a node command and finds its hot function', (t) => {
  const out = path.join(tempDir(t), 'run-out');
  const rawDir = path.join(out, 'raw');
  fs.mkdirSync(rawDir, { recursive: true });
  const planted = path.join(rawDir, 'my-baseline.cpuprofile');
  fs.writeFileSync(planted, '{"nodes":[]}', 'utf8');

  const result = runCli([
    'run',
    '-o',
    out,
    '--quiet',
    '--save-profile',
    '--',
    process.execPath,
    path.join(root, 'bench', 'burn.mjs'),
    '60000000',
  ]);
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);

  const report = readJson(path.join(out, 'report.json'));
  assert.equal(report.meta.source.startsWith('run: '), true);
  assert.equal(report.profile.codeFrames > 0, true);
  const burn = report.top.find((frame) => frame.name === 'burn');
  assert.ok(burn, 'the profiled frame list mentions burn');
  assert.ok(burn.self > 0, 'burn has self time');
  assert.ok(report.critical.some((frame) => frame.name === 'burn'));
  assert.ok(fs.existsSync(path.join(out, 'flamegraph.svg')));

  const raw = fs.readdirSync(rawDir).filter((name) => name.endsWith('.cpuprofile'));
  assert.ok(raw.length >= 2, 'the raw profiles are kept next to the planted file');
  assert.equal(report.meta.files.length, raw.length - 1);
  assert.ok(report.meta.files.every((file) => fs.existsSync(file)));
  assert.ok(fs.existsSync(planted), 'save-profile never deletes files it did not create');

  const manifest = readJson(path.join(rawDir, '.knuth-eye-manifest.json'));
  assert.equal(manifest.savedProfiles.length, raw.length - 1);
  assert.equal(manifest.savedProfiles.includes('my-baseline.cpuprofile'), false);
});

test('run profiles node --test children', (t) => {
  const out = path.join(tempDir(t), 'node-test-out');
  // node:test refuses to nest: clear NODE_TEST_CONTEXT so the inner --test run
  // spawns its child process (and that child writes the cpuprofile).
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = runCli(
    ['run', '-o', out, '--quiet', '--', process.execPath, '--test', path.join(root, 'bench', 'smoke.test.mjs')],
    { env },
  );
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  const report = readJson(path.join(out, 'report.json'));
  assert.ok(report.top.some((frame) => frame.name === 'smokeBurn'), 'the test child function was sampled');
});

test('run reports the target exit code while still writing the report', (t) => {
  const out = path.join(tempDir(t), 'fail-out');
  const result = runCli(['run', '-o', out, '--quiet', '--', process.execPath, '-e', 'process.exit(3)']);
  assert.equal(result.status, 3, result.stderr);
  assert.ok(fs.existsSync(path.join(out, 'report.json')));
});

test('check refuses to compare different units', (t) => {
  const directory = tempDir(t);
  assert.equal(runCli(['demo', '-o', path.join(directory, 'demo-out'), '--quiet']).status, 0);
  const samples = path.join(directory, 'samples.folded');
  fs.writeFileSync(samples, 'main;alpha 50\nmain;beta 50\n', 'utf8');
  const result = runCli(['check', path.join(directory, 'demo-out', 'demo.cpuprofile'), '--baseline', samples]);
  assert.equal(result.status, 2);
  assert.ok(result.stderr.includes('cannot compare ms shares with samples shares'), result.stderr);
});

test('check fails on a hotter frame and passes on an unchanged one', (t) => {
  const directory = tempDir(t);
  const baseline = path.join(directory, 'baseline.folded');
  const current = path.join(directory, 'current.folded');
  const stable = path.join(directory, 'stable.folded');
  fs.writeFileSync(baseline, 'main;alpha 50\nmain;beta 50\n', 'utf8');
  fs.writeFileSync(current, 'main;alpha 90\nmain;beta 10\n', 'utf8');
  fs.writeFileSync(stable, 'main;alpha 50\nmain;beta 50\n', 'utf8');

  const failed = runCli(['check', current, '--baseline', baseline]);
  assert.equal(failed.status, 1, failed.stderr);
  assert.ok(failed.stdout.includes('FAIL'));
  assert.ok(failed.stdout.includes('alpha'));

  const passed = runCli(['check', stable, '--baseline', baseline]);
  assert.equal(passed.status, 0, passed.stderr);
  assert.ok(passed.stdout.includes('PASS'));

  const json = runCli(['check', current, '--baseline', baseline, '--json']);
  const report = JSON.parse(json.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.regressions[0].name, 'alpha');

  fs.writeFileSync(path.join(directory, 'base-1.folded'), 'main;alpha 50\nmain;beta 50\n', 'utf8');
  fs.writeFileSync(path.join(directory, 'base-2.folded'), 'main;alpha 50\nmain;beta 50\n', 'utf8');
  const globbed = runCli(['check', current, '--baseline', path.join(directory, 'base-*.folded')]);
  assert.equal(globbed.status, 1, globbed.stderr);
  assert.ok(globbed.stdout.includes('alpha'));
});
