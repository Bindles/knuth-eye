import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { UsageError } from './errors.mjs';

const SUPPORTED = new Set(['node', 'node.exe', 'bun', 'bun.exe']);

export function runProfiled(command, options = {}) {
  if (!command.length) throw new UsageError('run needs a command, for example: knuth-eye run -- node test/foo.test.mjs');
  const executable = command[0];
  const base = path.basename(executable).toLowerCase();
  if (!SUPPORTED.has(base)) {
    throw new UsageError(
      `run can only profile node or bun (got "${executable}")\n  profile it with your platform's tool (perf, py-spy, pprof, ...) and use: knuth-eye analyze <profile>`,
    );
  }
  const targetArgs = command.slice(1);
  if (targetArgs.some((arg) => arg === '--cpu-prof' || arg.startsWith('--cpu-prof='))) {
    throw new UsageError('the command already passes --cpu-prof; remove it and let knuth-eye own the profile directory');
  }

  const repeat = Math.max(1, Math.round(options.repeat ?? 1));
  const intervalUs = Math.round(options.intervalUs ?? 1000);
  const capture = options.capture === true;
  const cwd = options.cwd ?? process.cwd();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'knuth-eye-'));
  const results = [];

  for (let index = 0; index < repeat; index += 1) {
    const directory = path.join(tempRoot, `run-${index + 1}`);
    fs.mkdirSync(directory, { recursive: true });
    const args = ['--cpu-prof', '--cpu-prof-dir', directory];
    if (Number.isFinite(intervalUs) && intervalUs > 0) args.push('--cpu-prof-interval', String(intervalUs));
    args.push(...targetArgs);

    const result = spawnSync(executable, args, {
      cwd,
      env: process.env,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });

    if (capture) {
      if (result.stdout) process.stderr.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
    }
    if (result.error) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
      throw new UsageError(`cannot start "${executable}": ${result.error.message}`);
    }

    let profiles = [];
    try {
      profiles = fs
        .readdirSync(directory)
        .filter((file) => file.endsWith('.cpuprofile'))
        .sort()
        .map((file) => path.join(directory, file));
    } catch {
      profiles = [];
    }

    results.push({
      index: index + 1,
      status: result.status,
      signal: result.signal,
      profiles,
    });
  }

  return {
    tempRoot,
    results,
    profiles: results.flatMap((result) => result.profiles),
  };
}

export function cleanupProfiles(tempRoot) {
  if (!tempRoot) return;
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {
    // best effort
  }
}
