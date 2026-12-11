import { knuthModelLabel, knuthVerdict } from './analysis.mjs';
import { attributionLines, framesLabel } from './report.mjs';
import { escapeXml as esc, fmtCount, fmtDuration, fmtPct, fmtPctOption, roundValue } from './util.mjs';
import { VERSION } from './version.mjs';

function clampPct(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function barPct(value) {
  const pct = clampPct(value);
  return pct > 0 && pct < 0.8 ? 0.8 : pct;
}

function siteOf(frame) {
  return frame.site && frame.site.label ? frame.site.label : '-';
}

function table(columns, rows) {
  const head = columns.map((column) => `<th class="${column.cls || ''}">${esc(column.label)}</th>`).join('');
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell, index) => {
            const value = cell && typeof cell === 'object' ? cell : { text: cell };
            const classes = [columns[index].cls || '', value.cls || ''].filter(Boolean).join(' ');
            return `<td${classes ? ` class="${classes}"` : ''}>${esc(value.text ?? '')}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function rankList(items) {
  if (!items.length) return '<p class="empty">No data in this profile.</p>';
  return `<ol class="rank">${items
    .map(
      (item) => `<li>
  <div class="rank-line"><span class="rank-name" title="${esc(item.title || item.label)}">${esc(item.label)}</span><span class="rank-value">${esc(item.value)}</span></div>
  <div class="rank-track"><i style="width:${barPct(item.pct).toFixed(2)}%"></i></div>
  ${item.meta ? `<div class="rank-meta">${esc(item.meta)}</div>` : ''}
</li>`,
    )
    .join('')}</ol>`;
}

function facts(rows) {
  return `<dl class="facts">${rows
    .filter(Boolean)
    .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`)
    .join('')}</dl>`;
}

function jsonScript(id, value) {
  const text = JSON.stringify(value).replace(/</g, '\\u003c');
  return `<script type="application/json" id="${id}">${text}</script>`;
}

const GRAPH_MIN_SHARE = 0.00005;

function encodeTree(root, criticalNames) {
  const names = [];
  const indexes = new Map();
  const threshold = (root.total || 0) * GRAPH_MIN_SHARE;
  let prunedNodes = 0;
  let prunedGroups = 0;

  const criticalKeep = new Set();
  const markCritical = (node) => {
    let found = criticalNames.has(node.name);
    for (const child of node.children.values()) {
      if (markCritical(child)) found = true;
    }
    if (found) criticalKeep.add(node);
    return found;
  };
  markCritical(root);

  const nameIndex = (name) => {
    let index = indexes.get(name);
    if (index === undefined) {
      index = names.length;
      indexes.set(name, index);
      names.push(name);
    }
    return index;
  };

  const countSubtree = (node) => {
    let count = 0;
    const pending = [node];
    while (pending.length) {
      const current = pending.pop();
      count += 1;
      for (const child of current.children.values()) pending.push(child);
    }
    return count;
  };

  const encode = (node) => {
    const kept = [];
    let smallTotal = 0;
    let smallSelf = 0;
    let smallCount = 0;
    let smallNodes = 0;
    const children = [...node.children.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const child of children) {
      if (threshold > 0 && child.total < threshold && !criticalKeep.has(child)) {
        smallTotal += child.total;
        smallSelf += child.self;
        smallCount += 1;
        smallNodes += countSubtree(child);
        continue;
      }
      kept.push(encode(child));
    }
    if (smallCount > 0) {
      const label = `(${smallCount} smaller frame${smallCount === 1 ? '' : 's'})`;
      kept.push([nameIndex(label), roundValue(smallSelf, 3), roundValue(smallTotal, 3), []]);
      prunedNodes += smallNodes;
      prunedGroups += 1;
    }
    kept.sort((a, b) => (names[a[0]] < names[b[0]] ? -1 : names[a[0]] > names[b[0]] ? 1 : 0));
    return [nameIndex(node.name), roundValue(node.self, 3), roundValue(node.total, 3), kept];
  };

  const encoded = encode(root);
  return {
    names,
    root: encoded,
    pruned: { nodes: prunedNodes, groups: prunedGroups, thresholdPct: roundValue(GRAPH_MIN_SHARE * 100, 4) },
  };
}

function statCards(analysis, insights) {
  const unit = analysis.unit;
  const stats = [
    {
      label: 'code time',
      value: unit === 'ms' ? fmtDuration(analysis.total, 'ms') : `${fmtCount(analysis.total)} samples`,
      note: `${fmtCount(analysis.sampleCount)} samples`,
    },
    {
      label: 'critical share',
      value: fmtPct(analysis.criticalTimePct),
      note: `${framesLabel(analysis.critical.length)} of ${fmtCount(analysis.frameCount)}`,
    },
    {
      label: 'code frames',
      value: fmtCount(analysis.frameCount),
      note: `${fmtCount(insights.counts.files)} files`,
    },
    {
      label: 'stack depth',
      value: String(analysis.maxDepth),
      note: `median ${insights.depth.median ?? '-'}`,
    },
    {
      label: 'coverage set',
      value: fmtCount(analysis.knuth.length),
      note: `${fmtPct(analysis.knuthFramePct)} of code`,
    },
    {
      label: 'quality',
      value: `${insights.quality.grade}`,
      note: `${insights.quality.score}/100`,
    },
  ];
  return `<dl class="kpis">${stats
    .map((stat) => `<div><dt>${esc(stat.label)}</dt><dd>${esc(stat.value)}</dd><span>${esc(stat.note)}</span></div>`)
    .join('')}</dl>`;
}

function timelineSection(insights, analysis) {
  const timeline = insights.timeline;
  if (!timeline) return '';
  const peak = Math.max(...timeline.buckets.map((bucket) => bucket.sharePct), 0.0001);
  const bars = timeline.buckets
    .map((bucket) => {
      const height = Math.max(2, (bucket.sharePct / peak) * 100);
      const from = fmtDuration(bucket.startMs, 'ms');
      const to = fmtDuration(bucket.startMs + timeline.bucketMs, 'ms');
      return `<i style="height:${height.toFixed(2)}%" title="${esc(`${from} – ${to}: ${fmtPct(bucket.sharePct)} of samples`)}"></i>`;
    })
    .join('');
  const hot = timeline.hot;
  const middle = fmtDuration(timeline.durationMs / 2, 'ms');
  return `<section class="card">
  <div class="card-head">
    <div><h2>Timeline</h2><p>When the time happened. Each bar is ${esc(fmtDuration(timeline.bucketMs, 'ms'))} of sampled code.</p></div>
    <span class="tag">${timeline.partial ? 'partial coverage' : `${esc(fmtDuration(timeline.durationMs, 'ms'))} sampled`}</span>
  </div>
  <div class="timeline">
    <span class="tl-hot" style="left:${hot.startPct.toFixed(2)}%;width:${(hot.endPct - hot.startPct).toFixed(2)}%"></span>
    <div class="tl-bars">${bars}</div>
  </div>
  <div class="tl-axis"><span>0</span><span>${esc(middle)}</span><span>${esc(fmtDuration(timeline.durationMs, 'ms'))}</span></div>
  <p class="note">The busiest ${fmtPctOption(roundValue(hot.endPct - hot.startPct, 1))}% of the run (${esc(fmtDuration((hot.startPct / 100) * timeline.durationMs, 'ms'))} – ${esc(fmtDuration((hot.endPct / 100) * timeline.durationMs, 'ms'))}) holds <strong>${esc(fmtPct(hot.sharePct))}</strong> of the samples.</p>
</section>`;
}

function whereSection(analysis, insights) {
  const unit = analysis.unit;
  const files = insights.files.slice(0, 8).map((file) => ({
    label: file.label,
    title: file.url || file.label,
    value: fmtPct(file.sharePct),
    pct: file.sharePct,
    meta: `${fmtDuration(file.self, unit)} · ${file.frames} frame${file.frames === 1 ? '' : 's'}${file.criticalFrames ? ` · ${file.criticalFrames} critical` : ''}`,
  }));
  const directories = insights.directories.slice(0, 8).map((directory) => ({
    label: directory.name,
    title: `${directory.name} (${directory.kind})`,
    value: fmtPct(directory.sharePct),
    pct: directory.sharePct,
    meta: `${fmtDuration(directory.self, unit)} · ${directory.kind} · ${directory.frames} frame${directory.frames === 1 ? '' : 's'}`,
  }));
  const sites = insights.sites.slice(0, 8).map((site) => ({
    label: site.frame || '(anonymous)',
    title: site.site,
    value: fmtPct(site.sharePct),
    pct: site.sharePct,
    meta: `${site.site} · ${fmtDuration(site.self, unit)}${site.critical ? ' · critical' : ''}`,
  }));
  return `<div class="grid3">
  <section class="card">
    <div class="card-head"><div><h2>Files</h2><p>Self time by source file.</p></div></div>
    ${rankList(files)}
  </section>
  <section class="card">
    <div class="card-head"><div><h2>Directories</h2><p>Your code, dependencies and runtime.</p></div></div>
    ${rankList(directories)}
  </section>
  <section class="card">
    <div class="card-head"><div><h2>Hot lines</h2><p>The exact leaves where samples landed.</p></div></div>
    ${rankList(sites)}
  </section>
</div>`;
}

function detailsSection(analysis, meta, insights) {
  const unit = analysis.unit;
  const sampling = insights.sampling;
  const factsList = [
    ['source', meta.sourceLabel],
    ['format', meta.formatLabel],
    ['unit', unit === 'ms' ? 'milliseconds from the profile timebase' : 'samples'],
    ['code time', unit === 'ms' ? fmtDuration(analysis.total, 'ms') : `${fmtCount(analysis.total)} weighted samples`],
    ['samples', `${fmtCount(analysis.sampleCount)} used of ${fmtCount(analysis.rawSampleCount)} parsed`],
    ['wall clock', insights.wallMs > 0 ? fmtDuration(insights.wallMs, 'ms') : 'not reported by this format'],
    [
      'sampling',
      sampling.intervalMs === null
        ? 'not reported'
        : `~${sampling.intervalMs.toFixed(2)} ms (${fmtCount(sampling.hz)} Hz)`,
    ],
    ['code frames', fmtCount(analysis.frameCount)],
    ['max stack depth', `${analysis.maxDepth} (mean ${insights.depth.mean})`],
    ['depth p90', String(insights.depth.p90 ?? '-')],
    ['files', `${fmtCount(insights.counts.files)}${insights.counts.unknownSelf > 0 ? ' + unsourced' : ''}`],
    ['directories', fmtCount(insights.counts.directories)],
    ['hot lines', fmtCount(insights.counts.sites)],
    ['recursive stacks', `${fmtCount(insights.recursion.stacks)} (max ${insights.recursion.maxRepeat}x)`],
    [
      'call tree',
      `${fmtCount(insights.tree.nodes)} nodes, ${fmtCount(insights.tree.leaves)} leaves, max ${fmtCount(insights.tree.maxChildren)} children`,
    ],
    ['quality', `${insights.quality.grade} (${insights.quality.score}/100)`],
  ];
  if (analysis.excluded.idleCount) {
    factsList.push([
      'idle excluded',
      `${fmtCount(analysis.excluded.idleCount)} samples${unit === 'ms' ? ` (${fmtDuration(analysis.excluded.idleWeight, 'ms')})` : ''}`,
    ]);
  }
  if (analysis.excluded.emptyCount || analysis.excluded.zeroCount) {
    factsList.push([
      'other excluded',
      `${fmtCount(analysis.excluded.emptyCount)} empty, ${fmtCount(analysis.excluded.zeroCount)} zero-weight`,
    ]);
  }
  if (meta.note) factsList.push(['note', meta.note]);

  const notes = insights.quality.notes.length
    ? `<ul class="notes">${insights.quality.notes
        .map((note) => `<li data-level="${esc(note.level)}">${esc(note.text)}</li>`)
        .join('')}</ul>`
    : '<p class="empty">No quality warnings.</p>';

  const depthRows = insights.depth.histogram.map((bin) =>
    `<div class="depth-row"><span class="depth-label">${bin.capped ? `${bin.depth}+` : bin.depth}</span><span class="depth-track"><i style="width:${barPct(bin.sharePct).toFixed(2)}%"></i></span><span class="depth-value">${esc(fmtPct(bin.sharePct))}</span></div>`,
  );

  const inclusiveRows = insights.inclusive.slice(0, 10).map((entry) => [
    { text: entry.name, cls: 'mono' },
    fmtDuration(entry.total, unit),
    fmtPct(entry.sharePct),
    fmtDuration(entry.self, unit),
    entry.occurrences,
  ]);

  const quality = [
    ['attributable code', fmtPct(insights.quality.codePct)],
    ['runtime overhead', fmtPct(insights.quality.runtimePct)],
    ['no source metadata', fmtPct(insights.quality.unknownPct)],
    ['sampling interval', sampling.intervalMs === null ? 'n/a' : `${sampling.intervalMs.toFixed(2)} ms`],
  ];

  return `<details class="card full" open>
  <summary><h2>Full profile</h2><span>every measured fact, saved in this page</span></summary>
  <div class="details-body">
    <h3>Profile facts</h3>
    ${facts(factsList)}
    <h3>Data quality</h3>
    <div class="quality-head">
      <span class="grade" data-grade="${esc(insights.quality.grade)}">${esc(insights.quality.grade)} · ${insights.quality.score}/100</span>
      <span class="hint">${esc(quality.map(([label, value]) => `${label} ${value}`).join(' · '))}</span>
    </div>
    ${notes}
    <h3>Where samples land (stack depth)</h3>
    <div class="depth">${depthRows.join('')}</div>
    <h3>Inclusive time</h3>
    <p class="hint">Total self time of every subtree rooted at a frame. A recursive frame can appear in several paths, so shares can sum past 100%.</p>
    ${table(
      [
        { label: 'frame' },
        { label: 'inclusive', cls: 'num' },
        { label: 'share', cls: 'num' },
        { label: 'self', cls: 'num' },
        { label: 'paths', cls: 'num' },
      ],
      inclusiveRows,
    )}
  </div>
</details>`;
}

function saveSection(analysis, meta, options) {
  const files = ['report.json', 'flamegraph.svg', 'report.md', 'flamegraph.folded', 'speedscope.json'];
  if (options.bundle) files.push('knuth-eye-profile.zip');
  return `<section class="card save-card">
  <div class="card-head">
    <div><h2>Save &amp; share</h2><p>This page embeds the whole analysis: no network, no dependencies, one file.</p></div>
    <span class="tag">${esc(fmtPct(analysis.criticalTimePct))} critical</span>
  </div>
  <div class="save">
    <button class="btn primary" id="download-json" type="button">Download JSON</button>
    <button class="btn" id="copy-summary" type="button">Copy summary</button>
    <a class="btn ghost" href="flamegraph.svg" download>flamegraph.svg</a>
    <a class="btn ghost" href="report.md" download>report.md</a>
    <a class="btn ghost" href="speedscope.json" download>speedscope.json</a>
  </div>
  <p class="note">Beside this file: ${files.map((file) => `<code>${esc(file)}</code>`).join(' ')}. Run with <code>--bundle</code> to pack every artifact into one deterministic zip. ${esc(meta.sourceLabel)}.</p>
</section>`;
}

export function htmlReport(analysis, meta, options = {}) {
  const top = options.top ?? 20;
  const insights = options.insights;
  if (!insights) throw new Error('htmlReport needs insights');
  const verdict = knuthVerdict(analysis);
  const unit = analysis.unit;
  const criticalNames = new Set(analysis.critical.map((frame) => frame.name));
  const graph = encodeTree(analysis.root, criticalNames);
  const frameMeta = {};
  for (const frame of analysis.frames) {
    frameMeta[frame.name] = [frame.kind, frame.site ? frame.site.label : '', roundValue(frame.sharePct, 3)];
  }
  const summaryRows = analysis.critical.slice(0, 10).map((frame) => [
    fmtDuration(frame.self, unit),
    fmtPct(frame.sharePct),
    frame.name,
    siteOf(frame),
  ]);
  const graphData = {
    unit,
    total: roundValue(analysis.total, 3),
    tree: graph,
    meta: frameMeta,
    pruned: graph.pruned,
    critical: analysis.critical.map((frame) => frame.name),
    summaryRows,
    headline: verdict.headline,
    model: knuthModelLabel(analysis),
    verdict: verdict.code,
  };

  const criticalRows = analysis.critical.slice(0, top).map((frame, index) => [
    index + 1,
    fmtDuration(frame.self, unit),
    fmtPct(frame.sharePct),
    fmtPct(frame.cumulativePct),
    { text: frame.kind, cls: 'kind' },
    { text: frame.name, cls: 'mono crit' },
    siteOf(frame),
  ]);
  const coverageRows = analysis.knuth.slice(0, top).map((frame, index) => [
    index + 1,
    fmtDuration(frame.self, unit),
    fmtPct(frame.sharePct),
    fmtPct(frame.cumulativePct),
    { text: frame.kind, cls: 'kind' },
    { text: frame.name, cls: 'mono' },
    siteOf(frame),
  ]);
  const stackRows = analysis.stacks.slice(0, Math.min(20, top)).map((stack, index) => [
    index + 1,
    fmtDuration(stack.weight, unit),
    fmtPct(stack.sharePct),
    { text: stack.frames.join(' › '), cls: 'mono stack' },
  ]);
  const criticalNote =
    analysis.critical.length > top ? `Showing the top ${top}; all ${analysis.critical.length} are in report.json.` : '';
  const coverageNote =
    analysis.knuth.length > top ? `Showing the top ${top}; all ${analysis.knuth.length} are in report.json.` : '';
  const attribution = attributionLines(analysis);

  return `<!doctype html>
<html lang="en" data-verdict="${esc(verdict.code)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="knuth-eye ${esc(VERSION)}">
<title>knuth-eye · ${esc(meta.sourceLabel)} · profile atlas</title>
<style>
:root{
  color-scheme:light;
  --paper:#faf6f0;--card:#fffdfa;--ink:#1c1712;--muted:#6d6053;--line:#e8ddcf;
  --accent:#0b5cad;--accent-soft:#e9f1fb;--warm:#c2410c;--good:#15803d;--warn:#b45309;
  --cell-stroke:#5f4d3d;--cell-ink:#241a12;--cell-l:88%;
  --serif:ui-serif,"Iowan Old Style","Palatino Linotype",Georgia,serif;
  --sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  --mono:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;
  --shadow:0 1px 2px rgba(40,28,16,.05),0 12px 32px -24px rgba(40,28,16,.25);
}
@media (prefers-color-scheme:dark){
  :root{color-scheme:dark;--paper:#14110e;--card:#1c1814;--ink:#f4ecdf;--muted:#af9f8e;--line:#342c24;
    --accent:#83bcff;--accent-soft:#1b2b3d;--warm:#fb923c;--good:#4ade80;--warn:#fbbf24;
    --cell-stroke:#0c0a08;--cell-ink:#1c1510;--cell-l:64%;
    --shadow:0 1px 2px rgba(0,0,0,.4),0 20px 40px -30px rgba(0,0,0,.8);}
}
*{box-sizing:border-box}
html{background:var(--paper)}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.6 var(--sans);-webkit-font-smoothing:antialiased}
.page{max-width:1180px;margin:0 auto;padding:44px 24px 80px}
h1,h2,h3,p{margin:0}
h1{font-family:var(--serif);font-size:clamp(34px,5vw,52px);line-height:1.02;letter-spacing:-.025em;margin:10px 0 12px}
h2{font-size:15px;line-height:1.3;letter-spacing:-.01em}
h3{font-size:12px;text-transform:uppercase;letter-spacing:.12em;color:var(--muted);margin:26px 0 10px}
a{color:var(--accent)}
code{font-family:var(--mono);font-size:.86em;background:color-mix(in srgb,var(--line) 45%,transparent);padding:1px 5px;border-radius:4px}
.hero{padding:8px 0 26px;border-bottom:1px solid var(--line);margin-bottom:24px}
.eyebrow{display:flex;gap:9px;align-items:center;font-family:var(--mono);font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted)}
.dot{width:7px;height:7px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 16%,transparent)}
.lede{color:var(--muted);max-width:78ch;font-size:14px}
.lede strong{color:var(--ink);font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:14px;overflow:hidden;margin:24px 0 0}
.kpis div{background:var(--card);padding:14px 16px 12px;min-width:0}
.kpis dt{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted)}
.kpis dd{font-family:var(--mono);font-size:19px;font-weight:600;letter-spacing:-.02em;margin:3px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpis span{display:block;font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 22px;margin:0 0 18px;box-shadow:var(--shadow)}
.card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;flex-wrap:wrap;margin-bottom:14px}
.card-head p{font-size:12.5px;color:var(--muted);margin-top:3px;max-width:70ch}
.tag{font-family:var(--mono);font-size:11px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:4px 10px;white-space:nowrap;background:var(--paper)}
.verdict{border-left:4px solid var(--accent);background:linear-gradient(100deg,var(--accent-soft),transparent 72%),var(--card)}
.verdict[data-code="confirmed"]{--accent:#15803d;--accent-soft:#eaf7ee;border-left-color:#15803d}
.verdict[data-code="mostly"]{--accent:#b45309;--accent-soft:#fdf3e3;border-left-color:#b45309}
.verdict[data-code="split"]{--accent:#c2410c;--accent-soft:#fdeee5;border-left-color:#c2410c}
.verdict[data-code="diffuse"]{--accent:#6d6053;--accent-soft:#f3eee7;border-left-color:#6d6053}
@media (prefers-color-scheme:dark){
  .verdict[data-code="confirmed"]{--accent:#4ade80;--accent-soft:#12251a}
  .verdict[data-code="mostly"]{--accent:#fbbf24;--accent-soft:#2a2110}
  .verdict[data-code="split"]{--accent:#fb923c;--accent-soft:#2b1a0f}
  .verdict[data-code="diffuse"]{--accent:#af9f8e;--accent-soft:#221d18}
}
.verdict-line{display:flex;gap:14px;align-items:flex-start}
.badge{font-family:var(--mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent);background:var(--accent-soft);border:1px solid color-mix(in srgb,var(--accent) 30%,transparent);border-radius:999px;padding:5px 11px;white-space:nowrap;margin-top:2px}
.verdict h2{font-family:var(--serif);font-size:clamp(21px,2.6vw,29px);line-height:1.14;letter-spacing:-.02em;font-weight:600}
.advice{margin:12px 0 0;color:var(--muted);max-width:88ch}
.gauge{position:relative;height:8px;border-radius:999px;background:color-mix(in srgb,var(--line) 70%,transparent);margin:18px 0 8px;overflow:visible}
.gauge-fill{position:absolute;inset:0 auto 0 0;border-radius:999px;background:var(--accent);opacity:.9}
.gauge-target{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);opacity:.55}
.gauge-legend{display:flex;justify-content:space-between;font-size:11px;color:var(--muted);font-family:var(--mono)}
.verdict-notes{list-style:none;padding:0;margin:14px 0 0;font-size:12.5px;color:var(--muted)}
.verdict-notes li{margin:3px 0}
.tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
input[type=search]{font:13px var(--mono);padding:8px 12px;border:1px solid var(--line);border-radius:9px;min-width:230px;background:var(--paper);color:var(--ink);outline:none}
input[type=search]:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent)}
.btn{font:12px var(--sans);font-weight:600;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:9px;padding:8px 12px;cursor:pointer;text-decoration:none;display:inline-block;line-height:1.2}
.btn:hover{border-color:var(--accent);color:var(--accent)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff}
.btn.primary:hover{opacity:.9;color:#fff}
.btn.ghost{background:transparent}
.hint,.note{font-size:12px;color:var(--muted)}
.crumb{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-family:var(--mono);font-size:11.5px;margin:4px 0 10px;min-height:20px}
.crumb button{font:inherit;border:0;background:none;color:var(--accent);cursor:pointer;padding:2px 0}
.crumb button:hover{text-decoration:underline}
.crumb .sep{color:var(--muted);opacity:.5}
.crumb .current{color:var(--muted)}
.graph{overflow:auto;max-height:72vh;border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:4px 0}
.graph svg{display:block;font-family:var(--mono);min-width:100%}
.cell rect{fill:hsl(var(--h) 62% var(--cell-l));stroke:var(--cell-stroke);stroke-width:1;shape-rendering:crispEdges;transition:filter .12s ease}
.cell:hover rect{filter:brightness(1.07) saturate(1.08)}
.cell text{font-size:11px;fill:var(--cell-ink);pointer-events:none;user-select:none}
.cell.crit rect{stroke:var(--accent);stroke-width:2}
.cell.hit rect{stroke:var(--warm);stroke-width:2}
.cell.dim{opacity:.28}
.legend{display:flex;gap:16px;align-items:center;flex-wrap:wrap;font-size:11.5px;color:var(--muted);margin-top:12px}
.legend .sw{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:5px;vertical-align:-1px;background:hsl(28 62% var(--cell-l));border:1px solid var(--cell-stroke)}
.legend .sw.crit{background:transparent;border:2px solid var(--accent)}
.legend .sw.runtime{background:hsl(205 62% var(--cell-l))}
.legend .sw.unknown{background:hsl(40 30% var(--cell-l))}
.legend .hint{margin-left:auto;font-family:var(--mono);font-size:11px}
.timeline{position:relative;height:78px;border-bottom:1px solid var(--line);margin-top:6px}
.tl-hot{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--accent) 12%,transparent);border-left:1px solid var(--accent);border-right:1px solid var(--accent);pointer-events:none;z-index:0}
.tl-bars{position:absolute;inset:0;display:flex;align-items:flex-end;gap:1px;z-index:1}
.tl-bars i{flex:1;min-width:1px;background:linear-gradient(180deg,var(--warm),color-mix(in srgb,var(--warm) 55%,var(--paper)));border-radius:2px 2px 0 0;opacity:.82}
.tl-bars i:hover{opacity:1}
.tl-axis{display:flex;justify-content:space-between;font-family:var(--mono);font-size:10.5px;color:var(--muted);padding-top:6px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-bottom:18px}
.grid3 .card{margin:0;min-width:0}
.rank{list-style:none;margin:0;padding:0}
.rank li{padding:8px 0;border-top:1px solid var(--line)}
.rank li:first-child{border-top:0;padding-top:2px}
.rank-line{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.rank-name{font-family:var(--mono);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rank-value{font-family:var(--mono);font-size:11.5px;font-variant-numeric:tabular-nums;color:var(--muted);white-space:nowrap}
.rank-track{height:4px;background:color-mix(in srgb,var(--line) 60%,transparent);border-radius:999px;margin:6px 0 4px;overflow:hidden}
.rank-track i{display:block;height:100%;background:var(--accent);opacity:.75;border-radius:999px}
.rank-meta{font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.table-wrap{overflow:auto;max-height:520px;border:1px solid var(--line);border-radius:12px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{text-align:left;padding:8px 11px;border-bottom:1px solid var(--line);vertical-align:top}
th{position:sticky;top:0;z-index:1;background:var(--card);font-size:10px;text-transform:uppercase;letter-spacing:.09em;color:var(--muted);font-weight:600}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover td{background:color-mix(in srgb,var(--accent-soft) 55%,transparent)}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
td.mono,th.mono{font-family:var(--mono);font-size:11.5px}
td.kind{color:var(--muted);font-size:11px}
td.crit{color:var(--accent);font-weight:700}
td.stack{overflow-wrap:anywhere;color:var(--muted)}
.full summary{display:flex;justify-content:space-between;gap:18px;align-items:baseline;cursor:pointer;list-style:none}
.full summary::-webkit-details-marker{display:none}
.full summary h2{display:inline}
.full summary span{font-size:11.5px;color:var(--muted)}
.full summary::after{content:"+";font-family:var(--mono);color:var(--muted);font-size:16px;margin-left:6px}
.full[open] summary::after{content:"–"}
.details-body{border-top:1px solid var(--line);margin-top:12px}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:0 28px;margin:0}
.facts div{display:flex;justify-content:space-between;gap:16px;padding:8px 0;border-bottom:1px solid var(--line);font-size:12.5px;min-width:0}
.facts dt{color:var(--muted);white-space:nowrap}
.facts dd{margin:0;text-align:right;font-family:var(--mono);font-size:11.5px;overflow-wrap:anywhere}
.quality-head{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.grade{font-family:var(--mono);font-size:11px;text-transform:uppercase;letter-spacing:.08em;padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:var(--paper)}
.grade[data-grade="excellent"]{color:var(--good);border-color:color-mix(in srgb,var(--good) 40%,transparent)}
.grade[data-grade="good"]{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 40%,transparent)}
.grade[data-grade="fair"]{color:var(--warn);border-color:color-mix(in srgb,var(--warn) 40%,transparent)}
.grade[data-grade="weak"]{color:var(--warm);border-color:color-mix(in srgb,var(--warm) 40%,transparent)}
.notes{list-style:none;margin:0;padding:0;display:grid;gap:7px}
.notes li{font-size:12.5px;color:var(--muted);padding-left:20px;position:relative}
.notes li::before{content:"·";position:absolute;left:7px;top:-1px;font-size:18px;color:var(--accent)}
.notes li[data-level="warn"]::before{content:"!";font:700 11px var(--mono);top:3px;color:var(--warn)}
.notes li[data-level="good"]::before{content:"+";font:700 13px var(--mono);top:2px;color:var(--good)}
.depth{display:grid;gap:4px}
.depth-row{display:grid;grid-template-columns:32px 1fr 52px;gap:10px;align-items:center;font-family:var(--mono);font-size:10.5px;color:var(--muted)}
.depth-label{text-align:right}
.depth-track{height:6px;background:color-mix(in srgb,var(--line) 60%,transparent);border-radius:999px;overflow:hidden}
.depth-track i{display:block;height:100%;background:var(--accent);opacity:.7;border-radius:999px}
.depth-value{text-align:right}
.save{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.empty{color:var(--muted);font-size:12.5px}
footer.page{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;border-top:1px solid var(--line);margin-top:34px;padding-top:18px;font-size:11.5px;color:var(--muted)}
footer.page em{color:var(--muted)}
#tip{position:fixed;z-index:99;left:0;top:0;max-width:400px;pointer-events:none;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:10px 12px;font:12px/1.5 var(--sans);box-shadow:0 10px 30px -12px rgba(20,14,8,.4);opacity:0;transform:translateY(4px);transition:opacity .1s ease,transform .1s ease}
#tip.on{opacity:1;transform:none}
#tip b{display:block;font-family:var(--mono);font-size:12px;margin-bottom:4px;overflow-wrap:anywhere}
#tip span{display:block}
#tip .muted{color:var(--muted)}
#tip .crit{color:var(--accent);font-weight:600}
@media (max-width:960px){.kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.grid3{grid-template-columns:1fr}.legend .hint{margin-left:0}}
@media (max-width:620px){.page{padding:26px 14px 60px}.kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.card{padding:16px}.card-head{flex-direction:column}.tools{width:100%}input[type=search]{flex:1;min-width:0}.verdict-line{flex-direction:column;gap:8px}.full summary{flex-wrap:wrap}}
@media print{
  body{background:#fff}.page{max-width:none;padding:0}.card{box-shadow:none;break-inside:avoid}
  .tools,.save,#tip{display:none}.graph{max-height:none}.table-wrap{max-height:none}
  a{color:inherit;text-decoration:none}
}
</style>
</head>
<body>
<main class="page">
<header class="hero">
  <div class="eyebrow"><span class="dot"></span> knuth-eye · profile atlas</div>
  <h1>Where the time went</h1>
  <p class="lede"><strong>${esc(meta.sourceLabel)}</strong> · ${esc(meta.formatLabel)}${meta.note ? ` · ${esc(meta.note)}` : ''}. Width is time; the blue outline is the critical ${esc(fmtPctOption(analysis.criticalPct))}%.</p>
  ${statCards(analysis, insights)}
</header>

<section class="card verdict" data-code="${esc(verdict.code)}">
  <div class="verdict-line">
    <span class="badge">${esc(verdict.code)}</span>
    <h2>${esc(verdict.headline)}</h2>
  </div>
  <p class="advice">${esc(verdict.advice)}</p>
  <div class="gauge" role="img" aria-label="critical share ${esc(fmtPct(analysis.criticalTimePct))} of the ${esc(fmtPctOption(analysis.coveragePct))}% target">
    <span class="gauge-fill" style="width:${clampPct(analysis.criticalTimePct).toFixed(2)}%"></span>
    <span class="gauge-target" style="left:${clampPct(analysis.coveragePct).toFixed(2)}%"></span>
  </div>
  <div class="gauge-legend"><span>critical ${esc(fmtPct(analysis.criticalTimePct))}</span><span>coverage target ${esc(fmtPctOption(analysis.coveragePct))}%</span></div>
  <ul class="verdict-notes">
${attribution.map((line) => `    <li>${esc(line)}</li>`).join('\n')}
${verdict.caveat ? `    <li>caveat: ${esc(verdict.caveat)}</li>` : ''}
    <li>${esc(knuthModelLabel(analysis))}</li>
  </ul>
</section>

<section class="card">
  <div class="card-head">
    <div><h2>The flamegraph</h2><p>Click a frame to zoom into its subtree. Hover for self time, inclusive time and site. The blue outline is the critical set.${graph.pruned.nodes ? ` Subtrees below ${graph.pruned.thresholdPct}% are grouped (${fmtCount(graph.pruned.nodes)} tiny call-tree nodes folded).` : ''}</p></div>
    <div class="tools">
      <input id="q" type="search" placeholder="find a frame…" autocomplete="off" spellcheck="false" aria-label="Find a frame by name">
      <span class="hint" id="hits"></span>
      <button class="btn ghost" id="reset" type="button">Reset zoom</button>
    </div>
  </div>
  <nav class="crumb" id="crumb" aria-label="Flamegraph zoom path"></nav>
  <div class="graph" id="graph"><svg id="fg" role="img" aria-label="Interactive flamegraph. Width is inclusive time."></svg></div>
  <div class="legend">
    <span><i class="sw crit"></i>critical ${esc(fmtPctOption(analysis.criticalPct))}%</span>
    <span><i class="sw"></i>your code</span>
    <span><i class="sw runtime"></i>runtime</span>
    <span><i class="sw unknown"></i>no source</span>
    <span class="hint">esc reset · / search · click zoom</span>
  </div>
  <noscript><p class="note">JavaScript is off: the same data is in <a href="flamegraph.svg">flamegraph.svg</a> and <code>report.json</code>.</p></noscript>
</section>

${timelineSection(insights, analysis)}

${whereSection(analysis, insights)}

<section class="card">
  <div class="card-head">
    <div><h2>The critical ${esc(fmtPctOption(analysis.criticalPct))}%</h2><p>Ranked by self time: the frames where samples actually landed.</p></div>
    <span class="tag">${esc(framesLabel(analysis.critical.length))} · ${esc(fmtPct(analysis.criticalTimePct))}</span>
  </div>
  ${table(
    [
      { label: '#', cls: 'num' },
      { label: 'self', cls: 'num' },
      { label: 'share', cls: 'num' },
      { label: 'cum.', cls: 'num' },
      { label: 'kind' },
      { label: 'frame' },
      { label: 'site' },
    ],
    criticalRows,
  )}
  ${criticalNote ? `<p class="note">${esc(criticalNote)}</p>` : ''}
</section>

<details class="card">
  <summary><h2>Frames needed for ${esc(fmtPctOption(analysis.coveragePct))}%</h2><span>${esc(framesLabel(analysis.knuth.length))} · ${esc(fmtPct(analysis.knuthFramePct))} of the code</span></summary>
  <div class="details-body">
  ${table(
    [
      { label: '#', cls: 'num' },
      { label: 'self', cls: 'num' },
      { label: 'share', cls: 'num' },
      { label: 'cum.', cls: 'num' },
      { label: 'kind' },
      { label: 'frame' },
      { label: 'site' },
    ],
    coverageRows,
  )}
  ${coverageNote ? `<p class="note">${esc(coverageNote)}</p>` : ''}
  </div>
</details>

<section class="card">
  <div class="card-head">
    <div><h2>Slowest stacks</h2><p>Each row is one sampled call path, largest first. The last frame is where that sample spent its self time.</p></div>
    <span class="tag">${esc(framesLabel(analysis.stacks.length))}</span>
  </div>
  ${table(
    [
      { label: '#', cls: 'num' },
      { label: 'time', cls: 'num' },
      { label: 'share', cls: 'num' },
      { label: 'stack' },
    ],
    stackRows,
  )}
</section>

${detailsSection(analysis, meta, insights)}

${saveSection(analysis, meta, options)}

<footer class="page">
  <span>Generated by knuth-eye ${esc(VERSION)} · ${esc(meta.formatLabel)} · ${esc(fmtCount(analysis.sampleCount))} samples</span>
  <span>“We should forget about small efficiencies, say about 97% of the time…” — Donald E. Knuth, 1974</span>
</footer>
</main>
<div id="tip" role="status" aria-live="polite"></div>
${jsonScript('knuth-data', graphData)}
${jsonScript('report-data', options.reportJson || {})}
<script>
(function () {
  'use strict';
  var payload = JSON.parse(document.getElementById('knuth-data').textContent);
  var names = payload.tree.names;
  var root = payload.tree.root;
  var meta = payload.meta || {};
  var critical = Object.create(null);
  (payload.critical || []).forEach(function (name) { critical[name] = true; });
  var graph = document.getElementById('graph');
  var svg = document.getElementById('fg');
  var tip = document.getElementById('tip');
  var crumb = document.getElementById('crumb');
  var hits = document.getElementById('hits');
  var input = document.getElementById('q');
  var reset = document.getElementById('reset');
  var focus = root;
  var path = [root];
  var rows = [];
  var query = '';
  var ROW = 22;

  function nameOf(node) { return names[node[0]] || '(anonymous)'; }
  function esc(value) {
    return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pct(value) {
    if (!isFinite(value)) return 'n/a';
    if (value === 0) return '0%';
    if (value < 0.01) return '<0.01%';
    return (value >= 10 ? value.toFixed(1) : value.toFixed(2)) + '%';
  }
  function ms(value) {
    if (payload.unit !== 'ms') return Math.round(value).toLocaleString('en-US') + ' samples';
    if (value >= 1000) return (value / 1000).toFixed(value >= 10000 ? 1 : 2) + ' s';
    if (value >= 100) return Math.round(value) + ' ms';
    return value.toFixed(value >= 10 ? 1 : 2) + ' ms';
  }
  function hue(name) {
    var kind = meta[name] ? meta[name][0] : 'unknown';
    if (kind === 'runtime') return 205;
    if (kind === 'unknown') return 40;
    var hash = 0;
    for (var i = 0; i < name.length; i += 1) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) >>> 0;
    return 14 + (hash % 34);
  }
  function glyphWidth(code) {
    return ((code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) || (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1f64f) || (code >= 0x1f900 && code <= 0x1f9ff) ||
      (code >= 0x20000 && code <= 0x3fffd)) ? 2 : 1;
  }
  function clip(text, width) {
    var columns = Math.floor((width - 8) / 6.6);
    if (columns < 3) return '';
    var used = 0;
    for (var index = 0; index < text.length; index += 1) {
      var code = text.codePointAt(index);
      used += glyphWidth(code);
      if (code > 0xffff) index += 1;
    }
    if (used <= columns) return text;
    var budget = columns - 1;
    var output = '';
    used = 0;
    for (var position = 0; position < text.length; position += 1) {
      var point = text.codePointAt(position);
      var size = glyphWidth(point);
      if (used + size > budget) break;
      output += String.fromCodePoint(point);
      used += size;
      if (point > 0xffff) position += 1;
    }
    return output ? output + '…' : '';
  }
  function visibleWidth() { return Math.max(graph.clientWidth - 2, 320); }

  function render() {
    var width = visibleWidth();
    var scale = width / (focus[2] || 1);
    rows = [];
    var maxDepth = 0;
    function walk(node, x, depth, trail) {
      var w = node[2] * scale;
      if (w < 0.6) return;
      if (depth > maxDepth) maxDepth = depth;
      rows.push({ n: node, x: x, w: w, depth: depth, trail: trail });
      var cursor = x;
      var kids = node[3];
      for (var i = 0; i < kids.length; i += 1) {
        var cw = kids[i][2] * scale;
        if (kids[i][2] > 0 && cw >= 0.6) walk(kids[i], cursor, depth + 1, trail.concat([kids[i]]));
        cursor += cw;
      }
    }
    walk(focus, 0, 0, path);
    var height = (maxDepth + 1) * ROW + 2;
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    var markup = [];
    for (var index = 0; index < rows.length; index += 1) {
      var row = rows[index];
      var name = nameOf(row.n);
      var isCrit = !!critical[name];
      var y = row.depth * ROW + 1;
      var label = clip(name, row.w);
      markup.push(
        '<g class="cell' + (isCrit ? ' crit' : '') + '" data-i="' + index + '" style="--h:' + hue(name) + '">' +
          '<rect x="' + row.x.toFixed(2) + '" y="' + y + '" width="' + Math.max(0, row.w - 1).toFixed(2) + '" height="' + (ROW - 3) + '" rx="2"><title>' + esc(name) + '</title></rect>' +
          (label ? '<text x="' + (row.x + 4).toFixed(2) + '" y="' + (y + 13) + '">' + esc(label) + '</text>' : '') +
        '</g>',
      );
    }
    svg.innerHTML = markup.join('');
    applySearch();
    drawCrumb();
  }

  function applySearch() {
    var needle = query.trim().toLowerCase();
    var cells = svg.querySelectorAll('.cell');
    var count = 0;
    for (var i = 0; i < cells.length; i += 1) {
      var match = !needle || nameOf(rows[i].n).toLowerCase().indexOf(needle) !== -1;
      cells[i].classList.toggle('hit', !!needle && match);
      cells[i].classList.toggle('dim', !!needle && !match);
      if (match) count += 1;
    }
    hits.textContent = needle ? count + ' of ' + rows.length + ' match' : rows.length + ' in view';
  }

  function drawCrumb() {
    crumb.innerHTML = '';
    path.forEach(function (node, index) {
      if (index > 0) {
        var separator = document.createElement('span');
        separator.className = 'sep';
        separator.textContent = '/';
        crumb.appendChild(separator);
      }
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = index === 0 ? 'all' : nameOf(node);
      if (index === path.length - 1) button.className = 'current';
      button.addEventListener('click', function () {
        focus = node;
        path = path.slice(0, index + 1);
        render();
      });
      crumb.appendChild(button);
    });
    var total = document.createElement('span');
    total.className = 'hint';
    total.textContent = pct((focus[2] / (payload.total || 1)) * 100) + ' of profile';
    crumb.appendChild(total);
  }

  function hideTip() { tip.classList.remove('on'); }

  function showTip(row, event) {
    var name = nameOf(row.n);
    var info = meta[name] || (name.indexOf('smaller frames)') !== -1 ? ['grouped', '', 0] : ['unknown', '', 0]);
    var selfShare = payload.total > 0 ? (row.n[1] / payload.total) * 100 : 0;
    var totalShare = focus[2] > 0 ? (row.n[2] / focus[2]) * 100 : 0;
    tip.innerHTML = '<b>' + esc(name) + '</b>' +
      '<span>self <strong>' + ms(row.n[1]) + '</strong> · ' + pct(selfShare) + ' of profile</span>' +
      '<span>total <strong>' + ms(row.n[2]) + '</strong> · ' + pct(totalShare) + ' of this view</span>' +
      '<span class="muted">' + esc(info[0]) + (info[1] ? ' · ' + esc(info[1]) : '') + '</span>' +
      (critical[name] ? '<span class="crit">critical frame</span>' : '');
    tip.classList.add('on');
    var box = tip.getBoundingClientRect();
    var left = event.clientX + 16;
    var top = event.clientY + 16;
    if (left + box.width > window.innerWidth - 12) left = event.clientX - box.width - 16;
    if (top + box.height > window.innerHeight - 12) top = event.clientY - box.height - 12;
    tip.style.left = Math.max(8, left) + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }

  function zoomTo(node, trail) {
    if (!node || node === focus) return;
    focus = node;
    path = trail;
    hideTip();
    render();
  }

  svg.addEventListener('mousemove', function (event) {
    var cell = event.target.closest ? event.target.closest('.cell') : null;
    if (!cell) { hideTip(); return; }
    var row = rows[Number(cell.getAttribute('data-i'))];
    if (row) showTip(row, event);
  });
  svg.addEventListener('mouseleave', hideTip);
  svg.addEventListener('click', function (event) {
    var cell = event.target.closest ? event.target.closest('.cell') : null;
    if (!cell) return;
    var row = rows[Number(cell.getAttribute('data-i'))];
    if (!row || row.n === focus || !row.n[3].length) return;
    zoomTo(row.n, row.trail);
  });

  input.addEventListener('input', function () {
    query = input.value;
    applySearch();
  });
  input.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    var needle = query.trim().toLowerCase();
    if (!needle) return;
    for (var i = 0; i < rows.length; i += 1) {
      if (nameOf(rows[i].n).toLowerCase().indexOf(needle) === -1) continue;
      var row = rows[i];
      if (row.n[3].length) zoomTo(row.n, row.trail);
      break;
    }
  });
  reset.addEventListener('click', function () {
    if (focus === root) return;
    focus = root;
    path = [root];
    render();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && focus !== root) {
      focus = root;
      path = [root];
      render();
    }
    if (event.key === '/' && document.activeElement !== input) {
      event.preventDefault();
      input.focus();
    }
  });
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });

  var download = document.getElementById('download-json');
  if (download) {
    download.addEventListener('click', function () {
      var blob = new Blob([document.getElementById('report-data').textContent], { type: 'application/json' });
      var link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'report.json';
      link.click();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    });
  }

  var copy = document.getElementById('copy-summary');
  if (copy) {
    copy.addEventListener('click', function () {
      var lines = ['# knuth-eye report', '', '**' + payload.headline + '**', '', '| self | share | frame | site |', '| ---: | ---: | --- | --- |'];
      payload.summaryRows.forEach(function (row) {
        lines.push('| ' + row[0] + ' | ' + row[1] + ' | ' + row[2] + ' | ' + row[3] + ' |');
      });
      lines.push('', payload.model + '.');
      var text = lines.join('\\n');
      function done() {
        var old = copy.textContent;
        copy.textContent = 'Copied';
        setTimeout(function () { copy.textContent = old; }, 1600);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () {});
      } else {
        var area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        try { document.execCommand('copy'); done(); } catch (error) { /* clipboard is best effort */ }
        area.remove();
      }
    });
  }

  render();
})();
</script>
</body>
</html>
`;
}
