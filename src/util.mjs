const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escapeXml(value) {
  return String(value)
    .replace(INVALID_XML, '\uFFFD')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function fmtCount(value) {
  if (!Number.isFinite(value)) return 'n/a';
  return Math.round(value).toLocaleString('en-US');
}

export function fmtDuration(value, unit = 'ms') {
  if (unit !== 'ms') return `${fmtCount(value)} samples`;
  if (!Number.isFinite(value)) return 'n/a';
  if (value >= 10000) return `${(value / 1000).toFixed(1)} s`;
  if (value >= 1000) return `${(value / 1000).toFixed(2)} s`;
  if (value >= 100) return `${Math.round(value)} ms`;
  if (value >= 10) return `${value.toFixed(1)} ms`;
  return `${value.toFixed(2)} ms`;
}

export function fmtPct(value) {
  if (!Number.isFinite(value)) return 'n/a';
  if (value === 0) return '0%';
  if (value < 0.01) return '<0.01%';
  return value >= 10 ? `${value.toFixed(1)}%` : `${value.toFixed(2)}%`;
}

export function pad(value, width, align = 'left') {
  const text = String(value);
  if (text.length >= width) return text;
  return align === 'right' ? text.padStart(width) : text.padEnd(width);
}

export function truncate(value, max) {
  const text = String(value);
  if (max <= 0) return '';
  if (text.length <= max) return text;
  if (max <= 3) return text.slice(0, max);
  return `${text.slice(0, max - 3)}...`;
}

export function wrapText(text, width, indent = '') {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= width) {
      line += ` ${word}`;
    } else {
      lines.push(indent + line);
      line = word;
    }
  }
  if (line) lines.push(indent + line);
  return lines;
}

const WIDE_RANGES = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f],
  [0x1f900, 0x1f9ff],
  [0x20000, 0x3fffd],
];

function isWide(codePoint) {
  for (const [start, end] of WIDE_RANGES) {
    if (codePoint >= start && codePoint <= end) return true;
  }
  return false;
}

export function columnWidth(text) {
  let width = 0;
  for (const character of String(text)) width += isWide(character.codePointAt(0)) ? 2 : 1;
  return width;
}

export function truncateColumns(text, maxColumns) {
  const value = String(text);
  if (maxColumns <= 0) return '';
  if (columnWidth(value) <= maxColumns) return value;
  const suffix = '...';
  if (maxColumns <= suffix.length) return '';
  const budget = maxColumns - suffix.length;
  let output = '';
  let used = 0;
  for (const character of value) {
    const width = isWide(character.codePointAt(0)) ? 2 : 1;
    if (used + width > budget) break;
    output += character;
    used += width;
  }
  return `${output}${suffix}`;
}

export function compareName(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function roundValue(value, digits = 3) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function fmtPctOption(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

export function siteLabel(url, line) {
  const text = String(url || '');
  if (!text) return '';
  let display = text;
  if (text.startsWith('file://')) {
    display = text.slice(7);
    try {
      display = decodeURIComponent(display);
    } catch {
      // keep the raw path when it cannot be decoded
    }
    display = display.replace(/^\/+([A-Za-z]:)/, '$1');
    const parts = display.split(/[\\/]/);
    const base = parts[parts.length - 1];
    if (base) display = base;
  }
  const lineNumber = Number.isFinite(line) && line >= 0 ? line + 1 : null;
  return lineNumber === null ? display : `${display}:${lineNumber}`;
}
