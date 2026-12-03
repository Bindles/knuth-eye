import { UsageError } from './errors.mjs';

function coerce(name, definition, raw) {
  if (definition.type === 'number') {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) {
      throw new UsageError(`--${name} expects a number, got "${raw}"`);
    }
    return value;
  }
  return raw;
}

export function parseArgs(argv, spec, options = {}) {
  const { stopAtFirstPositional = false } = options;
  const parsed = {};
  for (const [name, definition] of Object.entries(spec)) {
    if (definition.default !== undefined) parsed[name] = definition.default;
  }
  const positionals = [];
  let index = 0;

  for (; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--') {
      index += 1;
      break;
    }
    if (token === '-h' || token === '--help') {
      parsed.help = true;
      continue;
    }
    if (token === '-v' || token === '--version') {
      parsed.version = true;
      continue;
    }
    if (token.startsWith('--')) {
      const equals = token.indexOf('=');
      let name = equals === -1 ? token.slice(2) : token.slice(2, equals);
      const inlineValue = equals === -1 ? undefined : token.slice(equals + 1);
      let definition = spec[name];
      let negated = false;
      if (!definition && name.startsWith('no-')) {
        const inner = spec[name.slice(3)];
        if (inner && inner.type === 'boolean') {
          name = name.slice(3);
          definition = inner;
          negated = true;
        }
      }
      if (!definition) throw new UsageError(`unknown option "--${name}"`);
      if (definition.type === 'boolean') {
        if (inlineValue !== undefined) throw new UsageError(`--${name} is a switch and takes no value`);
        parsed[name] = !negated;
        continue;
      }
      let value = inlineValue;
      if (value === undefined) {
        value = argv[index + 1];
        index += 1;
      }
      if (value === undefined) throw new UsageError(`--${name} needs a value`);
      parsed[name] = coerce(name, definition, value);
      continue;
    }
    if (token.startsWith('-') && token.length > 1) {
      const alias = Object.entries(spec).find(([, definition]) => definition.short && `-${definition.short}` === token);
      if (!alias) throw new UsageError(`unknown option "${token}"`);
      const [name, definition] = alias;
      const value = argv[index + 1];
      index += 1;
      if (value === undefined) throw new UsageError(`${token} needs a value`);
      parsed[name] = coerce(name, definition, value);
      continue;
    }
    positionals.push(token);
    if (stopAtFirstPositional) {
      index += 1;
      break;
    }
  }

  return { options: parsed, positionals, rest: argv.slice(index) };
}
