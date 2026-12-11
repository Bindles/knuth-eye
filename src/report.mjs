import { knuthModelLabel, knuthVerdict } from './analysis.mjs';
import { insightsJson } from './insights.mjs';
import {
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

export function framesLabel(count) {
  return `${count} frame${count === 1 ? '' : 's'}`;
}

function measureLine(analysis) {
  const time = analysis.unit === 'ms' ? `${fmtDuration(analysis.total, 'ms')} of code time` : `${fmtCount(analysis.total)} weighted samples`;
  return `${fmtCount(analysis.sampleCount)} samples  -  ${time}  -  ${fmtCount(analysis.frameCount)} code frames  -  max depth ${analysis.maxDepth}`;
}

export function attributionLines(analysis) {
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
  const insights = options.insights;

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
  if (insights) {
    const sampling = insights.sampling.intervalMs === null ? null : `~${insights.sampling.intervalMs.toFixed(2)} ms sampling`;
    const detail = [
      `${fmtCount(insights.counts.files)} files`,
      `${fmtCount(insights.counts.directories)} directories`,
      sampling,
      `quality ${insights.quality.grade} ${insights.quality.score}/100`,
    ]
      .filter(Boolean)
      .join('  -  ');
    lines.push(`${rowLabel('detail')}${truncate(detail, 90)}`);
    for (const warning of insights.quality.notes.filter((note) => note.level === 'warn').slice(0, 2)) {
      for (const wrapped of wrapText(warning.text, 86, '')) lines.push(dim(`         ${wrapped}`));
    }
  }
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

export function jsonReport(analysis, meta, artifacts, insights) {
  const verdict = knuthVerdict(analysis);
  return {
    schema: 'knuth-eye/report/1',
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
    insights: insights ? insightsJson(insights) : null,
    artifacts: artifacts
      ? {
          directory: artifacts.directory,
          svg: artifacts.names.svg,
          html: artifacts.names.html,
          markdown: artifacts.names.md,
          json: artifacts.names.json,
          folded: artifacts.names.folded,
          speedscope: artifacts.names.speedscope,
          bundle: artifacts.names.bundle ?? null,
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
  if (options.insights) {
    const sampling = options.insights.sampling;
    lines.push(
      mdRow([
        'sampling',
        sampling.intervalMs === null ? 'not reported' : `~${sampling.intervalMs.toFixed(2)} ms (${fmtCount(sampling.hz)} Hz)`,
      ]),
    );
    if (options.insights.wallMs > 0) lines.push(mdRow(['wall clock', fmtDuration(options.insights.wallMs, 'ms')]));
    lines.push(mdRow(['quality', `${options.insights.quality.grade} (${options.insights.quality.score}/100)`]));
  }
  lines.push('');

  if (options.insights && options.insights.timeline) {
    const timeline = options.insights.timeline;
    lines.push('## Timeline');
    lines.push('');
    lines.push(
      `Sampled code spans **${fmtDuration(timeline.durationMs, 'ms')}**. The busiest ${fmtPctOption(roundValue(timeline.hot.endPct - timeline.hot.startPct, 1))}% of the run holds **${fmtPct(timeline.hot.sharePct)}** of the samples.`,
    );
    lines.push('');
  }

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

  if (options.insights) {
    const insights = options.insights;
    if (insights.files.length) {
      lines.push('## Where the time goes');
      lines.push('');
      lines.push('### Files');
      lines.push('');
      lines.push(mdRow(['share', 'self', 'frames', 'file']));
      lines.push(mdRow(['---:', '---:', '---:', '---']));
      for (const file of insights.files.slice(0, 8)) {
        lines.push(mdRow([fmtPct(file.sharePct), fmtDuration(file.self, analysis.unit), file.frames, file.label]));
      }
      lines.push('');
      lines.push('### Directories');
      lines.push('');
      lines.push(mdRow(['share', 'self', 'kind', 'directory']));
      lines.push(mdRow(['---:', '---:', '---', '---']));
      for (const directory of insights.directories.slice(0, 8)) {
        lines.push(
          mdRow([fmtPct(directory.sharePct), fmtDuration(directory.self, analysis.unit), directory.kind, directory.name]),
        );
      }
      lines.push('');
      if (insights.sites.length) {
        lines.push('### Hot lines');
        lines.push('');
        lines.push(mdRow(['share', 'self', 'frame', 'site']));
        lines.push(mdRow(['---:', '---:', '---', '---']));
        for (const site of insights.sites.slice(0, 8)) {
          lines.push(mdRow([fmtPct(site.sharePct), fmtDuration(site.self, analysis.unit), site.frame || '-', site.site]));
        }
        lines.push('');
      }
    }

    lines.push('## Profile details');
    lines.push('');
    lines.push(mdRow(['', '']));
    lines.push(mdRow(['---', '---']));
    lines.push(mdRow(['files', fmtCount(insights.counts.files)]));
    lines.push(mdRow(['directories', fmtCount(insights.counts.directories)]));
    lines.push(mdRow(['hot lines', fmtCount(insights.counts.sites)]));
    lines.push(mdRow(['mean stack depth', insights.depth.mean]));
    lines.push(mdRow(['median stack depth', insights.depth.median ?? '-']));
    lines.push(mdRow(['p90 stack depth', insights.depth.p90 ?? '-']));
    lines.push(mdRow(['recursive stacks', `${fmtCount(insights.recursion.stacks)} (max ${insights.recursion.maxRepeat}x)`]));
    lines.push(
      mdRow([
        'call tree',
        `${fmtCount(insights.tree.nodes)} nodes, ${fmtCount(insights.tree.leaves)} leaves, max ${fmtCount(insights.tree.maxChildren)} children`,
      ]),
    );
    lines.push('');
    if (insights.quality.notes.length) {
      lines.push('## Data quality');
      lines.push('');
      for (const note of insights.quality.notes) lines.push(`- ${note.text}`);
      lines.push('');
    }
    if (insights.inclusive.length) {
      lines.push('## Inclusive time');
      lines.push('');
      lines.push('Total self time of every subtree rooted at a frame; recursive frames can appear in several paths.');
      lines.push('');
      lines.push(mdRow(['frame', 'inclusive', 'share', 'self', 'paths']));
      lines.push(mdRow(['---', '---:', '---:', '---:', '---:']));
      for (const entry of insights.inclusive.slice(0, 10)) {
        lines.push(
          mdRow([entry.name, fmtDuration(entry.total, analysis.unit), fmtPct(entry.sharePct), fmtDuration(entry.self, analysis.unit), entry.occurrences]),
        );
      }
      lines.push('');
    }
  }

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
