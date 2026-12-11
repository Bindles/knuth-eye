import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from './args.mjs';
import { UsageError } from './errors.mjs';
import { analyze } from './analysis.mjs';
import { buildInsights } from './insights.mjs';
import { loadProfiles } from './formats.mjs';
import { writeArtifacts } from './artifacts.mjs';
import { consoleReport } from './report.mjs';
import { compareProfiles, formatDiff } from './compare.mjs';
import { createDemoProfile } from './demo.mjs';
import { cleanupProfiles, runProfiled } from './run.mjs';
import { VERSION } from './version.mjs';
import { fmtCount, fmtDuration, fmtPct, fmtPctOption } from './util.mjs';

const HELP = `knuth-eye ${VERSION} - the eye of Knuth

  "We should forget about small efficiencies, say about 97% of the time:
   premature optimization is the root of all evil."  - Donald E. Knuth, 1974

  Profiles a command (or reads a profile), builds a flamegraph, and ranks the
  slowest frames by self time: the critical 3% of code where the time goes.

usage
  knuth-eye run [options] -- <command...>
  knuth-eye analyze [options] <profile...>
  knuth-eye demo [options]
  knuth-eye check [options] <current-profile...> --baseline <baseline-profile...>

commands
  run       profile a node or bun command under the V8 CPU profiler, then analyze
  analyze   analyze existing profiles: .cpuprofile, speedscope JSON or folded stacks
  demo      generate a deterministic synthetic profile and analyze it (smoke test)
  check     exit 1 when a frame got slower than a saved baseline

options
  -o, --out <dir>          where artifacts go (default ./knuth-eye-out)
      --width <px>         flamegraph width (default 1200, 480..8000)
      --critical <pct>     share of code frames to flag as critical (default 3)
      --coverage <pct>     Knuth coverage target for the coverage set (default 97)
      --top <n>            maximum rows in the ranked tables (default 20)
      --include-idle       count (idle) samples instead of dropping them
      --no-collapse-internals  keep node: internal frames separate
      --collapse <regex>   merge frames matching the regex into "(collapsed)"
      --json               print the machine-readable report on stdout
      --quiet              write artifacts without printing the report
      --open               open report.html when done
      --title <text>       flamegraph title
      --bundle             pack every artifact into knuth-eye-profile.zip

run options
      --repeat <n>         run the command n times and merge the profiles (default 1)
      --interval-us <n>    sampling interval in microseconds (default 1000)
      --save-profile       copy the raw cpuprofiles into <out>/raw, for check baselines
      --keep               keep the temporary profile directory

check options
      --baseline <glob>    profile(s) to compare against (globs allowed)
      --tolerance <pp>     flag frames that gained this many share points (default 3)
      --min-share <pct>    ignore frames below this current share (default 0.5)
      --max-total-increase <pct>  fail if total code time grew by this % (default 25, 0 disables)

what the report means
  self time     samples whose innermost frame is the function: where time is spent
  critical %    the top ceil(pct% of code frames) by self time: the slowest code
  coverage set  the smallest set of frames whose self time covers the coverage target;
                Knuth's 97/3 rule predicts about 3% of the code - function-level
                profiles usually need more, and the report shows how much more
  verdict       confirmed | mostly | split | diffuse, from the critical share

inputs
  .cpuprofile        V8/Chrome profiles: node --cpu-prof, bun --cpu-prof, DevTools export
  speedscope JSON    sampled or evented profiles from speedscope.app and friends
  folded stacks      "frame;frame;leaf 12" lines from stackcollapse-* / pprof -traces

examples
  knuth-eye demo
  knuth-eye run -- node --test test/
  knuth-eye run --repeat 3 -- node bench/workload.mjs
  knuth-eye analyze profiles/*.cpuprofile
  knuth-eye check current.cpuprofile --baseline main.cpuprofile

exit codes
  0 ok   1 regressions (check) or the profiled command failed   2 bad usage
`;

const COMMON = {
  out: { type: 'string', short: 'o' },
  width: { type: 'number', default: 1200 },
  critical: { type: 'number', default: 3 },
  coverage: { type: 'number', default: 97 },
  top: { type: 'number', default: 20 },
  json: { type: 'boolean', default: false },
  quiet: { type: 'boolean', default: false },
  open: { type: 'boolean', default: false },
  bundle: { type: 'boolean', default: false },
  title: { type: 'string' },
  'include-idle': { type: 'boolean', default: false },
  'collapse-internals': { type: 'boolean', default: true },
  collapse: { type: 'string' },
};

const RUN_SPEC = {
  ...COMMON,
  repeat: { type: 'number', default: 1 },
  'interval-us': { type: 'number', default: 1000 },
  keep: { type: 'boolean', default: false },
  'save-profile': { type: 'boolean', default: false },
};

const CHECK_SPEC = {
  critical: { type: 'number', default: 3 },
  coverage: { type: 'number', default: 97 },
  'include-idle': { type: 'boolean', default: false },
  'collapse-internals': { type: 'boolean', default: true },
  collapse: { type: 'string' },
  baseline: { type: 'string' },
  tolerance: { type: 'number', default: 3 },
  'min-share': { type: 'number', default: 0.5 },
  'max-total-increase': { type: 'number', default: 25 },
  json: { type: 'boolean', default: false },
  quiet: { type: 'boolean', default: false },
};

const GLOB_PATTERN = /[*?[\]]/;

function colorEnabled() {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
}

function printHelp() {
  process.stdout.write(HELP);
}

function printVersion() {
  process.stdout.write(`${VERSION}\n`);
}

function validateCommon(options) {
  if (!(Number.isFinite(options.critical) && options.critical > 0 && options.critical <= 100)) {
    throw new UsageError('--critical must be a number greater than 0 and at most 100');
  }
  if (!(Number.isFinite(options.coverage) && options.coverage > 0 && options.coverage <= 100)) {
    throw new UsageError('--coverage must be a number greater than 0 and at most 100');
  }
  if (!(Number.isFinite(options.width) && options.width >= 480 && options.width <= 8000)) {
    throw new UsageError('--width must be between 480 and 8000');
  }
  if (!(Number.isFinite(options.top) && options.top >= 1 && options.top <= 200)) {
    throw new UsageError('--top must be between 1 and 200');
  }
}

function displayPath(file) {
  const relative = path.relative(process.cwd(), file);
  return relative && !relative.startsWith('..') ? relative : file;
}

function sourcesLabel(files) {
  const names = files.map((file) => displayPath(file));
  if (names.length === 1) return names[0];
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} (+${names.length - 3} more)`;
}

function formatLabelFor(loaded) {
  const name = (format) =>
    ({ v8: 'V8 cpuprofile', speedscope: 'speedscope', folded: 'folded stacks' })[format] ?? format;
  if (loaded.format === 'merged') {
    const kinds = [...new Set((loaded.meta.parts ?? []).map((part) => part.format))];
    return `merged ${kinds.map(name).join(' + ')}`;
  }
  return name(loaded.format);
}

function analysisOptions(unit, options) {
  return {
    unit,
    criticalPct: options.critical,
    coveragePct: options.coverage,
    includeIdle: Boolean(options['include-idle']),
    collapseInternals: options['collapse-internals'] !== false,
    collapsePattern: options.collapse ?? null,
  };
}

function analyzeFiles(files, options) {
  const loaded = loadProfiles(files);
  const analysis = analyze(loaded.stacks, analysisOptions(loaded.unit, options));
  const insights = buildInsights(analysis, {
    wallMs: loaded.meta.wallMs || 0,
    format: loaded.format,
    parts: loaded.meta.parts?.length ?? 1,
  });
  return {
    loaded,
    analysis,
    insights,
    meta: {
      files,
      fileCount: files.length,
      formatLabel: formatLabelFor(loaded),
      sourceLabel: sourcesLabel(files),
    },
  };
}

function expandInputs(args) {
  const files = [];
  for (const arg of args) {
    if (GLOB_PATTERN.test(arg) && typeof fs.globSync === 'function') {
      const pattern = arg.replace(/\\/g, '/');
      let matches = [];
      try {
        matches = fs.globSync(pattern, { cwd: process.cwd() });
      } catch (error) {
        throw new UsageError(`bad glob "${arg}": ${error.message}`);
      }
      if (!matches.length) throw new UsageError(`no profile files match "${arg}"`);
      files.push(...matches.map((match) => path.resolve(process.cwd(), match)));
      continue;
    }
    files.push(path.resolve(process.cwd(), arg));
  }
  const unique = [];
  const seen = new Set();
  for (const file of files) {
    if (seen.has(file)) continue;
    seen.add(file);
    unique.push(file);
  }
  return unique;
}

function openInBrowser(file) {
  try {
    if (process.platform === 'win32') {
      spawn('explorer.exe', [file], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [file], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [file], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // opening is best effort
  }
}

function printArtifacts(written) {
  const color = colorEnabled();
  const bold = (text) => (color ? `\x1b[1m${text}\x1b[0m` : text);
  const dim = (text) => (color ? `\x1b[2m${text}\x1b[0m` : text);
  const names = Object.values(written.files).map((file) => path.basename(file));
  process.stdout.write(`${bold('artifacts')}  ${displayPath(written.outDir)}\n`);
  process.stdout.write(`  ${names.slice(0, 6).join('  ')}\n`);
  if (names.length > 6) process.stdout.write(`  ${names.slice(6).join('  ')}\n`);
  process.stdout.write(dim('  report.html is a self-contained atlas; --bundle adds knuth-eye-profile.zip\n'));
}

function finish(analysis, meta, options, insights, artifactDirectory = null) {
  const written = writeArtifacts(analysis, meta, {
    outDir: options.out,
    directory: artifactDirectory ?? undefined,
    width: options.width,
    title: options.title,
    top: options.top,
    bundle: options.bundle,
    insights,
  });
  if (options.json) {
    process.stdout.write(`${JSON.stringify(written.json, null, 2)}\n`);
  } else if (!options.quiet) {
    process.stdout.write(`${consoleReport(analysis, meta, { color: colorEnabled(), top: options.top, insights })}\n\n`);
    printArtifacts(written);
  }
  if (options.open) openInBrowser(written.files.html);
}

async function analyzeCommand(rest) {
  const { options, positionals, rest: trailing } = parseArgs(rest, COMMON);
  if (options.help) {
    printHelp();
    return 0;
  }
  if (options.version) {
    printVersion();
    return 0;
  }
  const inputs = expandInputs([...positionals, ...trailing]);
  if (!inputs.length) {
    throw new UsageError('analyze needs at least one profile: .cpuprofile, speedscope JSON or folded stacks');
  }
  validateCommon(options);
  const { analysis, insights, meta } = analyzeFiles(inputs, options);
  finish(analysis, meta, options, insights);
  return 0;
}

async function demoCommand(rest) {
  const { options } = parseArgs(rest, COMMON);
  if (options.help) {
    printHelp();
    return 0;
  }
  if (options.version) {
    printVersion();
    return 0;
  }
  validateCommon(options);
  const outDir = path.resolve(options.out ?? 'knuth-eye-out');
  const profile = createDemoProfile(outDir);
  const { analysis, insights, meta } = analyzeFiles([profile], options);
  const demoMeta = {
    ...meta,
    files: ['demo.cpuprofile'],
    sourceLabel: 'demo: synthetic test-suite profile',
    formatLabel: 'V8 cpuprofile (synthetic, deterministic)',
    note: 'synthetic data: generated to exercise knuth-eye, not measured from your code',
  };
  finish(analysis, demoMeta, options, insights, '.');
  return 0;
}

async function runCommand(rest) {
  const { options, positionals, rest: trailing } = parseArgs(rest, RUN_SPEC, { stopAtFirstPositional: true });
  if (options.help) {
    printHelp();
    return 0;
  }
  if (options.version) {
    printVersion();
    return 0;
  }
  const command = [...positionals, ...trailing];
  if (!command.length) {
    throw new UsageError('run needs a command: knuth-eye run -- node test/foo.test.mjs');
  }
  validateCommon(options);
  if (!(Number.isFinite(options.repeat) && Math.round(options.repeat) === options.repeat && options.repeat >= 1 && options.repeat <= 20)) {
    throw new UsageError('--repeat must be an integer between 1 and 20');
  }
  if (!(Number.isFinite(options['interval-us']) && options['interval-us'] >= 50 && options['interval-us'] <= 100000)) {
    throw new UsageError('--interval-us must be between 50 and 100000');
  }

  const collected = runProfiled(command, {
    repeat: options.repeat,
    intervalUs: options['interval-us'],
    capture: options.json,
  });

  try {
    if (!collected.profiles.length) {
      throw new UsageError(
        `the profiler wrote no .cpuprofile files for: ${command.join(' ')}\n  run profiling works for node and bun; for other runtimes use: knuth-eye analyze <profile>`,
      );
    }

    const savedFiles = [];
    const rawDir = path.join(path.resolve(options.out ?? 'knuth-eye-out'), 'raw');
    if (options['save-profile']) {
      fs.mkdirSync(rawDir, { recursive: true });
      const manifestFile = path.join(rawDir, '.knuth-eye-manifest.json');
      let previous = [];
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        if (manifest && Array.isArray(manifest.savedProfiles)) previous = manifest.savedProfiles;
      } catch {
        previous = [];
      }
      for (const name of previous) {
        if (typeof name !== 'string' || path.basename(name) !== name) continue;
        fs.rmSync(path.join(rawDir, name), { force: true });
      }
      for (const file of collected.profiles) {
        const target = path.join(rawDir, path.basename(file));
        fs.copyFileSync(file, target);
        savedFiles.push(target);
      }
      fs.writeFileSync(
        manifestFile,
        `${JSON.stringify({ tool: 'knuth-eye', savedProfiles: savedFiles.map((file) => path.basename(file)) }, null, 2)}\n`,
        'utf8',
      );
    }
    const runFailed = (result) => (result.status ?? 0) !== 0 || Boolean(result.signal);
    if (!options.json && !options.quiet) {
      const failedRuns = collected.results.filter(runFailed);
      const totalProfiles = collected.profiles.length;
      process.stdout.write(
        `profiled ${command.join(' ')}\n  ${collected.results.length} run${collected.results.length === 1 ? '' : 's'}  -  ${fmtCount(totalProfiles)} cpuprofile${totalProfiles === 1 ? '' : 's'} collected${failedRuns.length ? `  -  target failed (${failedRuns.map((run) => (run.status === null ? `signal ${run.signal}` : `code ${run.status}`)).join(', ')})` : ''}\n\n`,
      );
    }

    const { analysis, insights, meta } = analyzeFiles(collected.profiles, options);
    const runMeta = {
      ...meta,
      files: savedFiles,
      fileCount: collected.profiles.length,
      sourceLabel: `run: ${command.join(' ')}`,
      note: options.repeat > 1 ? `${options.repeat} runs merged` : null,
    };
    finish(analysis, runMeta, options, insights);

    if (options['save-profile']) {
      const line = `raw profiles  ${displayPath(rawDir)}  (${fmtCount(savedFiles.length)} cpuprofile${savedFiles.length === 1 ? '' : 's'} for check --baseline)`;
      if (!options.json && !options.quiet) process.stdout.write(`  ${line}\n`);
      else process.stderr.write(`knuth-eye: ${line}\n`);
    }

    if (options.keep) {
      if (!options.json && !options.quiet) process.stdout.write(`  kept raw profiles in ${displayPath(collected.tempRoot)}\n`);
      else process.stderr.write(`knuth-eye: kept raw profiles in ${displayPath(collected.tempRoot)}\n`);
    }

    const failures = collected.results.filter(runFailed);
    if (failures.length) {
      return failures[0].status ?? 1;
    }
    return 0;
  } finally {
    if (!options.keep) cleanupProfiles(collected.tempRoot);
  }
}

async function checkCommand(rest) {
  const { options, positionals, rest: trailing } = parseArgs(rest, CHECK_SPEC);
  if (options.help) {
    printHelp();
    return 0;
  }
  if (options.version) {
    printVersion();
    return 0;
  }
  if (!(Number.isFinite(options.critical) && options.critical > 0 && options.critical <= 100)) {
    throw new UsageError('--critical must be a number greater than 0 and at most 100');
  }
  if (!(Number.isFinite(options.coverage) && options.coverage > 0 && options.coverage <= 100)) {
    throw new UsageError('--coverage must be a number greater than 0 and at most 100');
  }
  if (!(Number.isFinite(options.tolerance) && options.tolerance >= 0)) {
    throw new UsageError('--tolerance must be zero or more percentage points');
  }
  if (!(Number.isFinite(options['min-share']) && options['min-share'] >= 0 && options['min-share'] <= 100)) {
    throw new UsageError('--min-share must be between 0 and 100');
  }
  if (!(Number.isFinite(options['max-total-increase']) && options['max-total-increase'] >= 0)) {
    throw new UsageError('--max-total-increase must be zero or more percent (0 disables the total check)');
  }

  const args = [...positionals, ...trailing];
  const currentArgs = options.baseline ? args : args.slice(0, 1);
  const baselineArgs = options.baseline ? [options.baseline] : args.slice(1);
  if (!currentArgs.length || !baselineArgs.length) {
    throw new UsageError(
      'check needs a current profile and a baseline:\n  knuth-eye check current.cpuprofile --baseline main.cpuprofile\n  knuth-eye check \'out/raw/*.cpuprofile\' --baseline \'base/*.cpuprofile\'',
    );
  }
  const currentFiles = expandInputs(currentArgs);
  const baselineFiles = expandInputs(baselineArgs);

  const current = analyzeFiles(currentFiles, options);
  const baseline = analyzeFiles(baselineFiles, options);
  if (current.analysis.unit !== baseline.analysis.unit) {
    throw new UsageError(
      `cannot compare ${current.analysis.unit} shares with ${baseline.analysis.unit} shares: profile both sides with the same tool and unit`,
    );
  }
  const diff = compareProfiles(current.analysis, baseline.analysis, {
    tolerancePp: options.tolerance,
    minSharePct: options['min-share'],
    maxTotalIncreasePct: options['max-total-increase'],
  });

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          tool: { name: 'knuth-eye', version: VERSION },
          current: { files: currentFiles, source: current.meta.sourceLabel, format: current.meta.formatLabel },
          baseline: { files: baselineFiles, source: baseline.meta.sourceLabel, format: baseline.meta.formatLabel },
          ...diff,
        },
        null,
        2,
      )}\n`,
    );
  } else if (!options.quiet) {
    process.stdout.write(`${formatDiff(diff, { color: colorEnabled() })}\n`);
  }

  return diff.ok ? 0 : 1;
}

export async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return 0;
  }
  if (command === '--version' || command === '-v' || command === 'version') {
    printVersion();
    return 0;
  }
  if (command === 'run') return runCommand(rest);
  if (command === 'analyze') return analyzeCommand(rest);
  if (command === 'demo') return demoCommand(rest);
  if (command === 'check') return checkCommand(rest);
  throw new UsageError(`unknown command "${command}"`);
}
