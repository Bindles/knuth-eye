import { knuthModelLabel, knuthVerdict } from './analysis.mjs';
import {
  escapeXml,
  fmtCount,
  fmtDuration,
  fmtPct,
  fmtPctOption,
  pad,
  roundValue,
  truncate,
  wrapText,
} from './util.mjs';
import { VERSION } from './version.mjs';

const JSON_FRAME_LIMIT = 200;

const CRITICAL_COLUMNS = [
  { title: '#', width: 4, align: 'right' },
  { title: 'self', width: 9, align: 'right' },
  { title: 'share', width: 8, align: 'right' },
  { title: 'cum.', width: 8, align: 'right' },
  { title: 'frame', width: 28, align: 'left' },
  { title: 'site', width: 28, align: 'left' },
];

const STACK_COLUMNS = [
  { title: '#', width: 4, align: 'right' },
  { title: 'time', width: 9, align: 'right' },
  { title: 'share', width: 8, align: 'right' },
  { title: 'stack', width: 70, align: 'left' },
];

function siteOf(frame) {
  return frame.site && frame.site.label ? frame.site.label : '-';
}

function renderTable(columns, rows) {
  return [
    columns.map((column) => pad(column.title, column.width, column.align)).join('  ').trimEnd(),
    ...rows.map((row) => columns.map((column, index) => pad(row[index] ?? '', column.width, column.align)).join('  ').trimEnd()),
  ];
}

function idleDetail(analysis) {
  if (!analysis.excluded.idleCount) return null;
  const weight = analysis.unit === 'ms' ? ` = ${fmtDuration(analysis.excluded.idleWeight, 'ms')}` : '';
  return `${fmtCount(analysis.excluded.idleCount)} idle samples${weight} - not counted`;
}

function framesLabel(count) {
  return `${count} frame${count === 1 ? '' : 's'}`;
}

function measureLine(analysis) {
  const time = analysis.unit === 'ms' ? `${fmtDuration(analysis.total, 'ms')} of code time` : `${fmtCount(analysis.total)} weighted samples`;
  return `${fmtCount(analysis.sampleCount)} samples  -  ${time}  -  ${fmtCount(analysis.frameCount)} code frames  -  max depth ${analysis.maxDepth}`;
}

function attributionLines(analysis) {
  if (analysis.critical.length > 0 && analysis.critical.every((frame) => frame.kind === 'unknown')) {
    return ['this profile has no source metadata (folded stacks), so runtime and code cannot be split.'];
  }
  const pct = analysis.criticalAttributablePct;
  if (pct === null) return [];
  const unknownPct = analysis.criticalUnknownPct ?? 0;
  if (unknownPct > 0.05) {
    const runtimePct = Math.max(0, 100 - pct - unknownPct);
    const parts = [`${fmtPct(pct)} of the critical time is attributable code`];
    if (runtimePct > 0.05) parts.push(`${fmtPct(runtimePct)} is runtime overhead (GC, node internals, native)`);
    parts.push(`${fmtPct(unknownPct)} has no source metadata`);
    const lines = [`${parts.join('; ')}.`];
    if (pct < 50) lines.push('hint: --no-collapse-internals splits (node internals) into the actual internal frames');
    return lines;
  }
  if (pct >= 99.95) return ['all of the critical time is attributable code.'];
  if (pct <= 0.05) return ['all of the critical time is runtime overhead (GC, node internals, native).'];
  const lines = [
    `${fmtPct(pct)} of the critical time is attributable code; ${fmtPct(100 - pct)} is runtime overhead (GC, node internals, native).`,
  ];
  if (pct < 50) lines.push('hint: --no-collapse-internals splits (node internals) into the actual internal frames');
  return lines;
}

function criticalRows(analysis, limit) {
  const count = Math.min(limit ?? analysis.critical.length, analysis.critical.length);
  return analysis.critical.slice(0, count).map((frame, index) => [
    index + 1,
    fmtDuration(frame.self, analysis.unit),
    fmtPct(frame.sharePct),
    fmtPct(frame.cumulativePct),
    truncate(frame.name, 28),
    truncate(siteOf(frame), 28),
  ]);
}

export function consoleReport(analysis, meta, options = {}) {
  const color = options.color === true;
  const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const bold = (text) => paint('1', text);
  const dim = (text) => paint('2', text);
  const accent = (text) => paint('36', text);
  const verdict = knuthVerdict(analysis);
  const lines = [];
  const rowLabel = (text) => dim(pad(text, 9));
  const top = options.top ?? 20;

  lines.push(`${bold('knuth-eye')}${dim('  -  the eye of Knuth')}`);
  lines.push(dim(`the ${fmtPctOption(analysis.criticalPct)}% of code where the time actually goes`));
  lines.push('');
  lines.push(dim('  "We should forget about small efficiencies, say about 97% of the time:'));
  lines.push(dim('   premature optimization is the root of all evil."'));
  lines.push(dim('   - Donald E. Knuth, Structured Programming with go to Statements (1974)'));
  lines.push('');

  lines.push(`${rowLabel('profile')}${truncate(meta.sourceLabel, 90)}`);
  lines.push(`${rowLabel('')}${dim(truncate(`${meta.formatLabel}${meta.fileCount > 1 ? `, ${meta.fileCount} files merged` : ''}`, 90))}`);
  lines.push(`${rowLabel('measure')}${measureLine(analysis)}`);
  const idle = idleDetail(analysis);
  if (idle) lines.push(`${rowLabel('excluded')}${idle}`);
  if (meta.note) lines.push(`${rowLabel('note')}${dim(meta.note)}`);
  lines.push('');

  lines.push(
    `${bold(accent(`THE CRITICAL ${fmtPctOption(analysis.criticalPct)}%`))}${dim(`   the slowest ${analysis.critical.length} of ${analysis.frameCount} code frames, ranked by self time`)}`,
  );
  lines.push('');
  lines.push(...renderTable(CRITICAL_COLUMNS, criticalRows(analysis, top)).map((line) => `  ${line}`));
  if (analysis.critical.length > top) {
    lines.push(dim(`  ... ${analysis.critical.length - top} more critical frames in report.html / report.json`));
  }
  lines.push('');
  lines.push(`  ${bold(fmtPct(analysis.criticalTimePct))} of measured time is inside ${framesLabel(analysis.critical.length)}.`);
  for (const line of attributionLines(analysis)) {
    for (const wrapped of wrapText(line, 92, '  ')) lines.push(wrapped);
  }
  lines.push('');

  lines.push(`${bold('KNOTH CHECK')}${dim(`   "${knuthModelLabel(analysis)}"`)}`);
  lines.push(`  the critical ${fmtPctOption(analysis.criticalPct)}% carries ${fmtPct(analysis.criticalTimePct)} of the time`);
  lines.push(`  covering ${fmtPctOption(analysis.coveragePct)}% takes ${framesLabel(analysis.knuth.length)} = ${fmtPct(analysis.knuthFramePct)} of the code`);
  lines.push(`  ${bold(`verdict: ${verdict.code}`)}  ${verdict.headline}`);
  for (const line of wrapText(verdict.advice, 92, '  ')) lines.push(dim(line));
  if (verdict.caveat) lines.push(dim(`  caveat: ${verdict.caveat}`));
  lines.push('');

  if (analysis.stacks.length) {
    lines.push(`${bold('SLOWEST STACKS')}${dim('   the largest single samples; the last frame is self time')}`);
    lines.push('');
    const rows = analysis.stacks.slice(0, Math.min(10, top)).map((stack, index) => [
      index + 1,
      fmtDuration(stack.weight, analysis.unit),
      fmtPct(stack.sharePct),
      truncate(stack.frames.join(' > '), 70),
    ]);
    lines.push(...renderTable(STACK_COLUMNS, rows).map((line) => `  ${line}`));
    lines.push('');
  }

  return lines.join('\n');
}

function frameRow(frame, rank) {
  return {
    rank,
    name: frame.name,
    kind: frame.kind,
    self: roundValue(frame.self, 4),
    selfPct: roundValue(frame.sharePct, 3),
    cumulativePct: roundValue(frame.cumulativePct, 3),
    site: frame.site ? frame.site.label : null,
    url: frame.site ? frame.site.url : null,
    line: frame.site ? frame.site.line : null,
    critical: Boolean(frame.critical),
    inCoverageSet: Boolean(frame.knuth),
  };
}

export function jsonReport(analysis, meta, artifacts) {
  const verdict = knuthVerdict(analysis);
  return {
    tool: { name: 'knuth-eye', version: VERSION },
    meta: {
      source: meta.sourceLabel,
      format: meta.formatLabel,
      files: meta.files ?? [],
      note: meta.note ?? null,
    },
    profile: {
      unit: analysis.unit,
      codeTime: roundValue(analysis.total, 4),
      samples: analysis.sampleCount,
      rawSamples: analysis.rawSampleCount,
      codeFrames: analysis.frameCount,
      maxDepth: analysis.maxDepth,
      excluded: {
        idleSamples: analysis.excluded.idleCount,
        idleWeight: roundValue(analysis.excluded.idleWeight, 4),
        emptySamples: analysis.excluded.emptyCount,
        zeroWeightSamples: analysis.excluded.zeroCount,
      },
    },
    knuth: {
      model: knuthModelLabel(analysis),
      criticalPct: analysis.criticalPct,
      coveragePct: analysis.coveragePct,
      criticalFrames: analysis.critical.length,
      criticalTimePct: roundValue(analysis.criticalTimePct, 3),
      criticalAttributablePct: roundValue(analysis.criticalAttributablePct, 3),
      criticalUnknownPct: roundValue(analysis.criticalUnknownPct, 3),
      coverageFrames: analysis.knuth.length,
      coverageFramePct: roundValue(analysis.knuthFramePct, 3),
      coverageTimePct: roundValue(analysis.knuthTimePct, 3),
      verdict: verdict.code,
      headline: verdict.headline,
      advice: verdict.advice,
      caveat: verdict.caveat,
    },
    critical: analysis.critical.map((frame, index) => frameRow(frame, index + 1)),
    coverage: analysis.knuth.map((frame, index) => frameRow(frame, index + 1)),
    top: analysis.frames.slice(0, JSON_FRAME_LIMIT).map((frame, index) => frameRow(frame, index + 1)),
    warmStacks: analysis.stacks.map((stack) => ({
      frames: stack.frames.slice(),
      weight: roundValue(stack.weight, 4),
      sharePct: roundValue(stack.sharePct, 3),
    })),
    artifacts: artifacts
      ? {
          directory: artifacts.directory,
          svg: artifacts.files.svg,
          html: artifacts.files.html,
          markdown: artifacts.files.md,
          json: artifacts.files.json,
          folded: artifacts.files.folded,
          speedscope: artifacts.files.speedscope,
        }
      : null,
  };
}

function mdCell(value) {
  return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function mdRow(cells) {
  return `| ${cells.map((cell) => mdCell(cell)).join(' | ')} |`;
}

export function markdownReport(analysis, meta, options = {}) {
  const verdict = knuthVerdict(analysis);
  const top = options.top ?? 20;
  const lines = [];

  lines.push('# knuth-eye report');
  lines.push('');
  lines.push(`> "We should forget about small efficiencies, say about 97% of the time: premature optimization is the root of all evil."`);
  lines.push('> -- Donald E. Knuth, *Structured Programming with go to Statements* (1974)');
  lines.push('');
  lines.push(
    `**The critical ${fmtPctOption(analysis.criticalPct)}%: ${analysis.critical.length} of ${analysis.frameCount} code frames carry ${fmtPct(analysis.criticalTimePct)} of the measured time.**`,
  );
  lines.push('');
  lines.push('## Profile');
  lines.push('');
  lines.push(mdRow(['', '']));
  lines.push(mdRow(['---', '---']));
  lines.push(mdRow(['source', meta.sourceLabel]));
  lines.push(mdRow(['format', meta.formatLabel]));
  lines.push(mdRow(['code time', analysis.unit === 'ms' ? fmtDuration(analysis.total, 'ms') : `${fmtCount(analysis.total)} weighted samples`]));
  lines.push(mdRow(['samples', fmtCount(analysis.sampleCount)]));
  lines.push(mdRow(['code frames', fmtCount(analysis.frameCount)]));
  lines.push(mdRow(['max stack depth', analysis.maxDepth]));
  if (analysis.excluded.idleCount) {
    lines.push(mdRow(['idle excluded', `${fmtCount(analysis.excluded.idleCount)} samples${analysis.unit === 'ms' ? ` (${fmtDuration(analysis.excluded.idleWeight, 'ms')})` : ''}`]));
  }
  if (meta.note) lines.push(mdRow(['note', meta.note]));
  lines.push('');

  lines.push(`## The critical ${fmtPctOption(analysis.criticalPct)}%`);
  lines.push('');
  lines.push(mdRow(['#', 'self', 'share', 'cum.', 'frame', 'site']));
  lines.push(mdRow(['---', '---:', '---:', '---:', '---', '---']));
  for (const [index, frame] of analysis.critical.slice(0, top).entries()) {
    lines.push(
      mdRow([
        index + 1,
        fmtDuration(frame.self, analysis.unit),
        fmtPct(frame.sharePct),
        fmtPct(frame.cumulativePct),
        frame.name,
        siteOf(frame),
      ]),
    );
  }
  if (analysis.critical.length > top) lines.push('');
  if (analysis.critical.length > top) lines.push(`_${analysis.critical.length - top} more critical frames are in report.html and report.json._`);
  lines.push('');
  lines.push(`**${fmtPct(analysis.criticalTimePct)}** of measured time is inside ${framesLabel(analysis.critical.length)}.`);
  for (const line of attributionLines(analysis)) {
    lines.push('');
    lines.push(line);
  }
  lines.push('');

  lines.push('## Knuth check');
  lines.push('');
  lines.push(`> ${knuthModelLabel(analysis)}`);
  lines.push('');
  lines.push(`- the critical ${fmtPctOption(analysis.criticalPct)}% carries **${fmtPct(analysis.criticalTimePct)}** of the time`);
  lines.push(
    `- covering ${fmtPctOption(analysis.coveragePct)}% takes **${framesLabel(analysis.knuth.length)}** = **${fmtPct(analysis.knuthFramePct)}** of the code`,
  );
  lines.push(`- verdict: **${verdict.code}** - ${verdict.headline}`);
  lines.push(`- advice: ${verdict.advice}`);
  if (verdict.caveat) lines.push(`- caveat: ${verdict.caveat}`);
  lines.push('');

  lines.push(`### Frames needed for ${fmtPctOption(analysis.coveragePct)}%`);
  lines.push('');
  lines.push(mdRow(['#', 'self', 'share', 'cum.', 'frame', 'site']));
  lines.push(mdRow(['---', '---:', '---:', '---:', '---', '---']));
  for (const [index, frame] of analysis.knuth.slice(0, top).entries()) {
    lines.push(
      mdRow([
        index + 1,
        fmtDuration(frame.self, analysis.unit),
        fmtPct(frame.sharePct),
        fmtPct(frame.cumulativePct),
        frame.name,
        siteOf(frame),
      ]),
    );
  }
  if (analysis.knuth.length > top) lines.push('');
  if (analysis.knuth.length > top) lines.push(`_${analysis.knuth.length - top} more frames are in report.html and report.json._`);
  lines.push('');

  if (analysis.stacks.length) {
    lines.push('## Slowest stacks');
    lines.push('');
    lines.push(mdRow(['#', 'time', 'share', 'stack']));
    lines.push(mdRow(['---', '---:', '---:', '---']));
    for (const [index, stack] of analysis.stacks.slice(0, Math.min(10, top)).entries()) {
      lines.push(
        mdRow([index + 1, fmtDuration(stack.weight, analysis.unit), fmtPct(stack.sharePct), stack.frames.join(' > ')]),
      );
    }
    lines.push('');
  }

  lines.push('## How to read this');
  lines.push('');
  lines.push('- **self time** is the number of samples whose innermost frame is that function: where the time is actually spent.');
  lines.push('- **the critical %** is the top `ceil(pct% * code frames)` frames by self time - the slowest code.');
  lines.push(
    "- **the coverage set** is the smallest set of frames whose self time adds up to the coverage target. Knuth's rule puts the default at about 3% of the code; the report prints the real number for whatever share you ask for.",
  );
  lines.push(
    '- **caveat**: profiles with fewer than 10 code frames are too small for the verdict to mean much; the report says so next to the verdict.',
  );
  lines.push('- **verdict codes**: confirmed >= coverage target, mostly >= 80%, split >= 55%, diffuse otherwise.');
  lines.push(
    `- artifacts next to this report: flamegraph.svg, report.html, report.json, flamegraph.folded (one unit = 1${analysis.unit === 'ms' ? 'us' : ' sample'}), speedscope.json.`,
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function htmlTable(columns, rows) {
  const head = columns
    .map((column) => `<th${column.num ? ' class="num"' : ''}>${escapeXml(column.label)}</th>`)
    .join('');
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, index) => {
            const column = columns[index];
            const classes = [column.num ? 'num' : '', column.mono ? 'mono' : '', cell && cell.className ? cell.className : '']
              .filter(Boolean)
              .join(' ');
            const text = cell && typeof cell === 'object' ? cell.text : cell;
            return `<td${classes ? ` class="${classes}"` : ''}>${escapeXml(text ?? '')}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('\n');
  return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

export function htmlReport(analysis, meta, svg, options = {}) {
  const top = options.top ?? 20;
  const verdict = knuthVerdict(analysis);
  const inlineSvg = String(svg).replace(/^<\?xml[^>]*>\s*/, '');
  const criticalTable = htmlTable(
    [
      { label: '#', num: true },
      { label: 'self', num: true },
      { label: 'share', num: true },
      { label: 'cum.', num: true },
      { label: 'frame', mono: true },
      { label: 'site', mono: true },
    ],
    analysis.critical.slice(0, top).map((frame, index) => [
      index + 1,
      fmtDuration(frame.self, analysis.unit),
      fmtPct(frame.sharePct),
      fmtPct(frame.cumulativePct),
      { text: frame.name, className: 'crit' },
      siteOf(frame),
    ]),
  );
  const coverageTable = htmlTable(
    [
      { label: '#', num: true },
      { label: 'self', num: true },
      { label: 'share', num: true },
      { label: 'cum.', num: true },
      { label: 'frame', mono: true },
      { label: 'site', mono: true },
    ],
    analysis.knuth.slice(0, top).map((frame, index) => [
      index + 1,
      fmtDuration(frame.self, analysis.unit),
      fmtPct(frame.sharePct),
      fmtPct(frame.cumulativePct),
      frame.name,
      siteOf(frame),
    ]),
  );
  const stacksTable = htmlTable(
    [
      { label: '#', num: true },
      { label: 'time', num: true },
      { label: 'share', num: true },
      { label: 'stack', mono: true },
    ],
    analysis.stacks.slice(0, Math.min(20, top)).map((stack, index) => [
      index + 1,
      fmtDuration(stack.weight, analysis.unit),
      fmtPct(stack.sharePct),
      stack.frames.join(' > '),
    ]),
  );

  const criticalNote =
    analysis.critical.length > top
      ? `critical table: showing the top ${top}, ${analysis.critical.length - top} more in report.json`
      : '';
  const coverageNote =
    analysis.knuth.length > top
      ? `coverage table: showing the top ${top}, ${analysis.knuth.length - top} more in report.json`
      : '';
  const stackNote =
    analysis.stacks.length > Math.min(20, top)
      ? `stack table: showing the top ${Math.min(20, top)} of ${analysis.stacks.length}`
      : '';

  const stats = [
    { label: 'code time', value: analysis.unit === 'ms' ? fmtDuration(analysis.total, 'ms') : `${fmtCount(analysis.total)} samples` },
    { label: 'samples', value: fmtCount(analysis.sampleCount) },
    { label: 'code frames', value: fmtCount(analysis.frameCount) },
    { label: 'max depth', value: String(analysis.maxDepth) },
    { label: `critical ${fmtPctOption(analysis.criticalPct)}%`, value: framesLabel(analysis.critical.length) },
    { label: 'their share of time', value: fmtPct(analysis.criticalTimePct) },
  ];
  if (analysis.excluded.idleCount) {
    stats.push({
      label: 'idle excluded',
      value: analysis.unit === 'ms' ? `${fmtCount(analysis.excluded.idleCount)} (${fmtDuration(analysis.excluded.idleWeight, 'ms')})` : fmtCount(analysis.excluded.idleCount),
    });
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>knuth-eye - flamegraph report</title>
<style>
:root{color-scheme:light;--ink:#1d1712;--muted:#6b5d51;--line:#e6dcd1;--accent:#0b5cad;--bg:#faf6f0;--card:#fffdfa}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1280px;margin:0 auto;padding:40px 24px 64px}
.eyebrow{text-transform:uppercase;letter-spacing:.12em;font-size:11px;color:var(--muted);margin:0 0 10px}
h1{font-size:30px;line-height:1.15;margin:0 0 10px}
.lede{color:var(--muted);margin:0 0 22px;max-width:80ch}
.stats{display:flex;flex-wrap:wrap;gap:10px 28px;margin:0 0 26px;padding:18px 20px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.stats div{min-width:118px}
.stats dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.stats dd{margin:2px 0 0;font-variant-numeric:tabular-nums;font-weight:600}
section{margin:0 0 30px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted);margin:0 0 12px}
.quote{margin:0 0 14px;padding:14px 18px;border-left:3px solid var(--accent);background:var(--card);color:#3d332b;font-style:italic}
.quote footer{font-style:normal;color:var(--muted);font-size:12px;margin-top:6px}
.verdict{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:16px 18px}
.verdict strong{display:block;margin-bottom:4px;font-size:16px}
.verdict p{margin:6px 0 0;color:var(--muted)}
.graph{border:1px solid var(--line);border-radius:12px;background:#fff;padding:12px;overflow:auto}
.graph svg{max-width:100%;height:auto;display:block}
.toolbar{display:flex;gap:12px;align-items:center;margin:0 0 10px;flex-wrap:wrap}
input[type=search]{font:inherit;padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:300px;background:var(--card);color:var(--ink)}
.hint{color:var(--muted);font-size:12px}
table{width:100%;border-collapse:collapse;font-size:13px;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th,td{text-align:left;padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);font-weight:600}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
td.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
td.crit,.crit{color:var(--accent);font-weight:700}
.scroll{max-height:420px;overflow:auto;border-radius:12px}
details{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:12px 16px;margin:0 0 30px}
summary{cursor:pointer;color:var(--muted);font-size:13px}
details[open] summary{margin-bottom:12px}
.note{color:var(--muted);font-size:12px;margin:10px 0 0}
footer.page{color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:16px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px}
</style>
</head>
<body>
<main>
<header>
  <p class="eyebrow">knuth-eye - the eye of Knuth</p>
  <h1>Where did the time go?</h1>
  <p class="lede">A flamegraph profile reduced to the question Knuth asked: which small part of this code is worth optimizing? Width is time. The blue outline is the critical ${escapeXml(fmtPctOption(analysis.criticalPct))}%.</p>
  <dl class="stats">
${stats.map((stat) => `    <div><dt>${escapeXml(stat.label)}</dt><dd>${escapeXml(stat.value)}</dd></div>`).join('\n')}
  </dl>
</header>

<section>
  <div class="quote">
    "We should forget about small efficiencies, say about 97% of the time: premature optimization is the root of all evil."
    <footer>Donald E. Knuth, <em>Structured Programming with go to Statements</em> (1974)</footer>
  </div>
  <div class="verdict">
    <strong>${escapeXml(verdict.code)} - ${escapeXml(verdict.headline)}</strong>
    <p>${escapeXml(verdict.advice)}</p>
    <p>${escapeXml(fmtPct(analysis.criticalTimePct))} of measured time is inside ${escapeXml(framesLabel(analysis.critical.length))} of the critical set.</p>
${attributionLines(analysis).map((line) => `    <p>${escapeXml(line)}</p>`).join('\n')}
${verdict.caveat ? `    <p class="note">caveat: ${escapeXml(verdict.caveat)}</p>` : ''}
  </div>
</section>

<section>
  <h2>The flamegraph</h2>
  <div class="toolbar">
    <input id="frame-filter" type="search" placeholder="filter frames by name (e.g. parse, node internals)" autocomplete="off" spellcheck="false">
    <span class="hint" id="filter-hits"></span>
    <span class="hint">hover a frame for self time, share and source site</span>
  </div>
  <div class="graph">
${inlineSvg}
  </div>
  <p class="note">${escapeXml(meta.sourceLabel)} - ${escapeXml(meta.formatLabel)}${meta.note ? ` - ${escapeXml(meta.note)}` : ''}</p>
</section>

<section>
  <h2>The critical ${escapeXml(fmtPctOption(analysis.criticalPct))}% - the slowest code</h2>
  ${criticalTable}
  ${criticalNote ? `<p class="note">${escapeXml(criticalNote)}</p>` : ''}
</section>

<details>
  <summary>Frames needed to cover ${escapeXml(fmtPctOption(analysis.coveragePct))}% of the time (${framesLabel(analysis.knuth.length)} = ${escapeXml(fmtPct(analysis.knuthFramePct))} of the code)</summary>
  <div class="scroll">
  ${coverageTable}
  </div>
  ${coverageNote ? `<p class="note">${escapeXml(coverageNote)}</p>` : ''}
</details>

<section>
  <h2>Slowest stacks</h2>
  ${stacksTable}
  ${stackNote ? `<p class="note">${escapeXml(stackNote)}</p>` : ''}
  <p class="note">Each row is one sampled stack, largest first. The last frame is where that sample spent its self time; the rest are the call path that led there.</p>
</section>

<footer class="page">
  Generated by knuth-eye ${escapeXml(VERSION)}. Artifacts beside this file: <code>flamegraph.svg</code>, <code>report.md</code>, <code>report.json</code>, <code>flamegraph.folded</code>, <code>speedscope.json</code>.
  Verdict codes: confirmed, mostly, split, diffuse.
</footer>
</main>
<script>
(function () {
  var input = document.getElementById('frame-filter');
  var hits = document.getElementById('filter-hits');
  var frames = Array.prototype.slice.call(document.querySelectorAll('svg .frame'));
  if (!input) return;
  function apply() {
    var needle = input.value.trim().toLowerCase();
    var count = 0;
    for (var i = 0; i < frames.length; i += 1) {
      var name = (frames[i].getAttribute('data-name') || '').toLowerCase();
      var match = !needle || name.indexOf(needle) !== -1;
      frames[i].style.opacity = match ? '1' : '0.15';
      if (match) count += 1;
    }
    if (hits) hits.textContent = needle ? count + ' of ' + frames.length + ' frames match' : frames.length + ' frames';
  }
  input.addEventListener('input', apply);
  apply();
})();
</script>
</body>
</html>
`;
}
