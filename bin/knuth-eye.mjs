#!/usr/bin/env node
import { main } from '../src/cli.mjs';
import { UsageError } from '../src/errors.mjs';

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code ?? 0;
  },
  (error) => {
    if (error instanceof UsageError) {
      process.stderr.write(`knuth-eye: ${error.message}\n\n  try: knuth-eye help\n`);
      process.exitCode = 2;
      return;
    }
    process.stderr.write(`knuth-eye: ${error && error.stack ? error.stack : error}\n`);
    process.exitCode = 1;
  },
);
