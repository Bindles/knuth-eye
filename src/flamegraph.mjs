import { clamp, compareName, escapeXml, fmtCount, fmtDuration, fmtPct, fmtPctOption, truncateColumns } from './util.mjs';

const PAD_X = 16;
const ROW_H = 18;
const HEADER_H = 104;
const LABEL_CHAR_W = 6.6;

function fix(value) {
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

function hashHue(name) {
  let hash = 0;
  for (const character of name) {
    hash = (Math.imul(hash, 31) + character.codePointAt(0)) >>> 0;
  }
  return hash;
}

function frameFill(name, depth, kind) {
  if (kind === 'runtime') {
    const lightness = Math.max(72, 92 - depth * 3);
    return `hsl(205, 32%, ${lightness}%)`;
  }
  if (kind === 'unknown') {
    const lightness = Math.max(72, 92 - depth * 3);
    return `hsl(38, 16%, ${lightness}%)`;
  }
  const hash = hashHue(name);
  const hue = 8 + (hash % 44);
  const saturation = 58 + (hash % 22);
  const lightness = Math.max(70, 93 - depth * 4);
  return `hsl(${hue}, ${saturation}%, ${lightness}%)`;
}

function labelText(name, width) {
  const available = Math.floor((width - 8) / LABEL_CHAR_W);
  if (available < 4) return '';
  return truncateColumns(name, available);
}

function tooltipFor(node, analysis, aggregatesByName) {
  if (node.depth === 0) {
    return [
      'all',
      `${fmtDuration(analysis.total, analysis.unit)} of code time`,
      `${fmtCount(analysis.frameCount)} code frames, max depth ${analysis.maxDepth}`,
      `the critical ${fmtPctOption(analysis.criticalPct)}% carries ${fmtPct(analysis.criticalTimePct)}`,
    ].join('\n');
  }
  const aggregate = aggregatesByName.get(node.name);
  const lines = [node.name];
  lines.push(`self ${fmtDuration(node.self, analysis.unit)} (${fmtPct((node.self / analysis.total) * 100)} of code time)`);
  if (aggregate && aggregate.kind) lines.push(`kind ${aggregate.kind}`);
  if (aggregate && aggregate.site && aggregate.site.label) lines.push(`site (hottest) ${aggregate.site.label}`);
  lines.push(`this frame and below ${fmtDuration(node.total, analysis.unit)} (${fmtPct((node.total / analysis.total) * 100)})`);
  return lines.join('\n');
}

function timelineMarkup(insights, analysis, usable) {
  if (!insights || !insights.timeline) return { top: null, markup: [] };
  const timeline = insights.timeline;
  const top = HEADER_H + (Math.max(analysis.maxDepth, 1) + 1) * ROW_H + 12;
  const barsTop = top + 16;
  const maxBar = 26;
  const peak = Math.max(...timeline.buckets.map((bucket) => bucket.sharePct), 0.0001);
  const barWidth = usable / timeline.buckets.length;
  const markup = [];
  markup.push(
    `<text class="small" x="${PAD_X}" y="${top + 9}">${escapeXml(
      truncateColumns(
        `timeline  -  ${timeline.buckets.length} buckets over ${fmtDuration(timeline.durationMs, 'ms')} of sampled code  -  the busiest ${fmtPctOption(
          Math.round((timeline.hot.endPct - timeline.hot.startPct) * 10) / 10,
        )}% of the run holds ${fmtPct(timeline.hot.sharePct)} of the samples`,
        Math.floor((usable - 4) / 6.6),
      ),
    )}</text>`,
  );
  const hotX = PAD_X + usable * (timeline.hot.startPct / 100);
  const hotWidth = usable * ((timeline.hot.endPct - timeline.hot.startPct) / 100);
  markup.push(
    `<rect x="${fix(hotX)}" y="${barsTop - 3}" width="${fix(hotWidth)}" height="${maxBar + 6}" fill="#0b5cad" fill-opacity="0.08"/>`,
  );
  for (const bucket of timeline.buckets) {
    const height = Math.max(1, (bucket.sharePct / peak) * maxBar);
    markup.push(
      `<rect x="${fix(PAD_X + bucket.index * barWidth)}" y="${fix(barsTop + maxBar - height)}" width="${fix(Math.max(0.8, barWidth - 1))}" height="${fix(height)}" fill="#c2410c" fill-opacity="0.78"><title>${escapeXml(
        `${fmtDuration(bucket.startMs, 'ms')}  -  ${fmtPct(bucket.sharePct)} of samples`,
      )}</title></rect>`,
    );
  }
  markup.push(
    `<line x1="${PAD_X}" y1="${barsTop + maxBar + 1}" x2="${PAD_X + usable}" y2="${barsTop + maxBar + 1}" stroke="#e0d3c3" stroke-width="1"/>`,
  );
  return { top, height: 52, markup };
}

export function renderFlamegraph(analysis, options = {}) {
  const insights = options.insights ?? null;
  const width = Math.round(clamp(Number(options.width) || 1200, 480, 8000));
  const title = options.title || 'Flamegraph - where the time went';
  const subtitle = options.subtitle || '';
  const note = options.note || '';
  const usable = width - PAD_X * 2;
  const scale = analysis.total > 0 ? usable / analysis.total : 0;

  const root = analysis.root;
  root.x = PAD_X;
  root.width = usable;

  const place = (node) => {
    let cursor = node.x;
    const children = [...node.children.values()].sort((a, b) => compareName(a.name, b.name));
    for (const child of children) {
      child.width = child.total * scale;
      child.x = cursor;
      cursor += child.width;
      place(child);
    }
  };
  place(root);

  const maxDepth = Math.max(analysis.maxDepth, 1);
  const bodyHeight = (maxDepth + 1) * ROW_H;
  const timeline = timelineMarkup(insights, analysis, usable);
  const graphBottom = HEADER_H + bodyHeight;
  const footerTop = graphBottom + (timeline.top !== null ? timeline.height + 12 : 16);
  const height = footerTop + 86;

  const criticalNames = new Set(analysis.critical.map((frame) => frame.name));
  const aggregatesByName = new Map(analysis.frames.map((frame) => [frame.name, frame]));
  const markup = [];

  const walk = (node) => {
    const isRoot = node === root;
    const critical = !isRoot && criticalNames.has(node.name);
    const aggregate = isRoot ? null : aggregatesByName.get(node.name);
    const kind = aggregate ? aggregate.kind : 'unknown';
    const y = HEADER_H + node.depth * ROW_H + 1;
    if (node.width >= 0.5) {
      const fill = isRoot ? '#ded4c8' : frameFill(node.name, node.depth, kind);
      const stroke = critical ? '#0b5cad' : '#4b3a2c';
      const strokeWidth = critical ? '1.5' : '0.6';
      const strokeOpacity = critical ? '1' : '0.45';
      const label = labelText(node.name, node.width);
      const labelY = HEADER_H + node.depth * ROW_H + 13;
      markup.push(
        `<g class="frame" data-name="${escapeXml(node.name)}" data-kind="${escapeXml(kind)}"${critical ? ' data-critical="1"' : ''}>` +
          `<rect x="${fix(node.x)}" y="${y}" width="${fix(node.width)}" height="${ROW_H - 2}" rx="1" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-opacity="${strokeOpacity}">` +
          `<title>${escapeXml(tooltipFor(node, analysis, aggregatesByName))}</title>` +
          '</rect>' +
          (label ? `<text class="label${critical ? ' crit' : ''}" x="${fix(node.x + 4)}" y="${labelY}">${escapeXml(label)}</text>` : '') +
          '</g>',
      );
    }
    const children = [...node.children.values()].sort((a, b) => compareName(a.name, b.name));
    for (const child of children) walk(child);
  };
  walk(root);

  const maxColumnsH1 = Math.floor((width - PAD_X * 2) / 10.2);
  const maxColumnsBody = Math.floor((width - PAD_X * 2) / 7.2);
  const maxColumnsSmall = Math.floor((width - PAD_X * 2) / 6.6);
  const h1 = truncateColumns(title, maxColumnsH1);
  const subtitleLine = truncateColumns(
    subtitle ? `${subtitle}  -  ${fmtDuration(analysis.total, analysis.unit)} of code time  -  ${fmtCount(analysis.frameCount)} code frames` : `${fmtDuration(analysis.total, analysis.unit)} of code time  -  ${fmtCount(analysis.frameCount)} code frames`,
    maxColumnsBody,
  );
  const criticalLine = truncateColumns(
    `the critical ${fmtPctOption(analysis.criticalPct)}%: ${analysis.critical.length} of ${analysis.frameCount} code frames carry ${fmtPct(analysis.criticalTimePct)}  -  covering ${fmtPctOption(analysis.coveragePct)}% takes ${analysis.knuth.length} frames (${fmtPct(analysis.knuthFramePct)} of code)`,
    maxColumnsBody,
  );
  const noteLine = truncateColumns(
    `hover a frame for self time, share and site  -  blue outline = the critical ${fmtPctOption(analysis.criticalPct)}%${analysis.excluded.idleCount ? `  -  ${fmtCount(analysis.excluded.idleCount)} idle samples excluded` : ''}${note ? `  -  ${note}` : ''}`,
    maxColumnsSmall,
  );
  const qualityLine = insights
    ? truncateColumns(
        `${fmtCount(insights.counts.files)} files  -  ${
          insights.sampling.intervalMs === null ? 'sampling unknown' : `~${insights.sampling.intervalMs.toFixed(2)} ms sampling`
        }  -  quality ${insights.quality.grade} ${insights.quality.score}/100  -  ${fmtCount(insights.counts.sites)} hot lines`,
        maxColumnsSmall,
      )
    : '';

  const quote = truncateColumns(
    '"We should forget about small efficiencies, say about 97% of the time: premature optimization is the root of all evil." - Donald E. Knuth, 1974',
    maxColumnsSmall,
  );

  const legendCritical = truncateColumns(
    `critical ${fmtPctOption(analysis.criticalPct)}%  -  ${analysis.critical.length} frames to optimize, and stop`,
    Math.floor((width - PAD_X * 2 - 24) / LABEL_CHAR_W),
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="knuth-eye-svg-title knuth-eye-svg-desc" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace">`,
    '<title id="knuth-eye-svg-title">Flamegraph by knuth-eye</title>',
    `<desc id="knuth-eye-svg-desc">${escapeXml(analysis.critical.length)} of ${escapeXml(analysis.frameCount)} code frames carry ${escapeXml(fmtPct(analysis.criticalTimePct))} of the measured time. Width is time; the leaf of each stack is self time.</desc>`,
    '<style><![CDATA[' +
      '.label{font-size:11px;fill:#241a12;pointer-events:none}' +
      '.label.crit{font-weight:700}' +
      '.h1{font-size:17px;font-weight:700;fill:#1d1712}' +
      '.h2{font-size:12px;fill:#3d332b}' +
      '.small{font-size:11px;fill:#6b5d51}' +
      '.quote{font-size:11px;font-style:italic;fill:#6b5d51}' +
      '.frame rect{shape-rendering:crispEdges}' +
      ']]></style>',
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#fffaf4"/>`,
    `<text class="h1" x="${PAD_X}" y="32">${escapeXml(h1)}</text>`,
    `<text class="h2" x="${PAD_X}" y="56">${escapeXml(subtitleLine)}</text>`,
    `<text class="h2" x="${PAD_X}" y="76">${escapeXml(criticalLine)}</text>`,
    `<text class="small" x="${PAD_X}" y="94">${escapeXml(noteLine)}</text>`,
    ...markup,
    ...timeline.markup,
    `<rect x="${PAD_X}" y="${footerTop + 4}" width="12" height="12" rx="1" fill="#f2b071" stroke="#4b3a2c" stroke-width="0.6"/>`,
    `<text class="small" x="${PAD_X + 20}" y="${footerTop + 14}">frame  -  width is time; hover for self time and site; leaf = where the samples landed</text>`,
    `<rect x="${PAD_X}" y="${footerTop + 24}" width="12" height="12" rx="1" fill="#fffaf4" stroke="#0b5cad" stroke-width="1.5"/>`,
    `<text class="small" x="${PAD_X + 20}" y="${footerTop + 34}">${escapeXml(legendCritical)}</text>`,
    qualityLine ? `<text class="small" x="${PAD_X}" y="${footerTop + 52}">${escapeXml(qualityLine)}</text>` : '',
    `<text class="quote" x="${PAD_X}" y="${footerTop + (qualityLine ? 72 : 56)}">${escapeXml(quote)}</text>`,
    '</svg>',
  ]
    .filter(Boolean)
    .join('\n');
}
