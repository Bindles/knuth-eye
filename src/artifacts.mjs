import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { knuthVerdict } from './analysis.mjs';
import { renderFlamegraph } from './flamegraph.mjs';
import { htmlReport } from './html.mjs';
import { jsonReport, markdownReport } from './report.mjs';
import { createZip } from './zip.mjs';
import { VERSION } from './version.mjs';

export const FILES = {
  svg: 'flamegraph.svg',
  html: 'report.html',
  md: 'report.md',
  json: 'report.json',
  folded: 'flamegraph.folded',
  speedscope: 'speedscope.json',
};

const BUNDLE = 'knuth-eye-profile.zip';

export function artifactNames(bundle = false) {
  return bundle ? { ...FILES, bundle: BUNDLE } : { ...FILES };
}

export function foldedText(analysis) {
  const lines = [];
  for (const stack of analysis.exportStacks) {
    const weight = analysis.unit === 'ms' ? Math.max(1, Math.round(stack.weight * 1000)) : Math.max(1, Math.round(stack.weight));
    lines.push(`${stack.frames.join(';')} ${weight}`);
  }
  return lines.length ? `${lines.join('\n')}\n` : '';
}

export function speedscopeText(analysis) {
  const frameIndex = new Map();
  const frames = [];
  const samples = [];
  const weights = [];
  for (const stack of analysis.exportStacks) {
    const indexes = [];
    for (const name of stack.frames) {
      let index = frameIndex.get(name);
      if (index === undefined) {
        index = frames.length;
        frameIndex.set(name, index);
        frames.push({ name });
      }
      indexes.push(index);
    }
    samples.push(indexes);
    weights.push(analysis.unit === 'ms' ? Math.max(1, Math.round(stack.weight * 1000)) : Math.max(1, Math.round(stack.weight)));
  }
  const endValue = weights.reduce((total, weight) => total + weight, 0);
  return JSON.stringify(
    {
      $schema: 'https://www.speedscope.app/file-format-schema.json',
      shared: { frames },
      profiles: [
        {
          type: 'sampled',
          name: 'knuth-eye',
          unit: analysis.unit === 'ms' ? 'microseconds' : 'samples',
          startValue: 0,
          endValue,
          samples,
          weights,
        },
      ],
    },
    null,
    0,
  );
}

function writeBundle(target, names, outDir, meta, analysis, insights) {
  const entries = [];
  const files = [];
  for (const [key, name] of Object.entries(names)) {
    if (key === 'bundle') continue;
    const data = fs.readFileSync(path.join(outDir, name));
    entries.push({ name, data });
    files.push({ name, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') });
  }
  const manifest = {
    schema: 'knuth-eye/bundle/1',
    tool: { name: 'knuth-eye', version: VERSION },
    source: meta.sourceLabel,
    format: meta.formatLabel,
    note: meta.note ?? null,
    profile: {
      unit: analysis.unit,
      codeTime: analysis.total,
      samples: analysis.sampleCount,
      codeFrames: analysis.frameCount,
      maxDepth: analysis.maxDepth,
    },
    knuth: {
      verdict: knuthVerdict(analysis).code,
      criticalPct: analysis.criticalPct,
      criticalFrames: analysis.critical.length,
      criticalTimePct: analysis.criticalTimePct,
      coveragePct: analysis.coveragePct,
      coverageFrames: analysis.knuth.length,
    },
    quality: insights ? { grade: insights.quality.grade, score: insights.quality.score } : null,
    files,
  };
  entries.push({ name: 'manifest.json', data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8') });
  fs.writeFileSync(target, createZip(entries));
  return manifest;
}

export function writeArtifacts(analysis, meta, options = {}) {
  const outDir = path.resolve(options.outDir ?? 'knuth-eye-out');
  const directory = options.directory ?? outDir;
  const insights = options.insights;
  if (!insights) throw new Error('writeArtifacts needs insights');
  const names = artifactNames(Boolean(options.bundle));
  const files = {};
  for (const [key, name] of Object.entries(names)) files[key] = path.join(outDir, name);
  fs.mkdirSync(outDir, { recursive: true });

  const svg = renderFlamegraph(analysis, {
    width: options.width,
    title: options.title,
    subtitle: meta.sourceLabel,
    note: meta.note,
    insights,
  });
  const json = jsonReport(analysis, meta, { directory, names }, insights);
  const markdown = markdownReport(analysis, meta, { top: options.top, insights });
  const html = htmlReport(analysis, meta, {
    top: options.top,
    insights,
    reportJson: json,
    bundle: Boolean(options.bundle),
  });

  fs.writeFileSync(files.svg, `${svg}\n`, 'utf8');
  fs.writeFileSync(files.html, html, 'utf8');
  fs.writeFileSync(files.md, markdown, 'utf8');
  fs.writeFileSync(files.json, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
  fs.writeFileSync(files.folded, foldedText(analysis), 'utf8');
  fs.writeFileSync(files.speedscope, `${speedscopeText(analysis)}\n`, 'utf8');

  if (options.bundle) writeBundle(files.bundle, names, outDir, meta, analysis, insights);

  return { outDir, files, names, svg, json };
}
