import fs from 'node:fs';
import path from 'node:path';
import { renderFlamegraph } from './flamegraph.mjs';
import { htmlReport, jsonReport, markdownReport } from './report.mjs';

const FILES = {
  svg: 'flamegraph.svg',
  html: 'report.html',
  md: 'report.md',
  json: 'report.json',
  folded: 'flamegraph.folded',
  speedscope: 'speedscope.json',
};

function artifactPaths(outDir) {
  const resolved = path.resolve(outDir);
  const files = {};
  for (const [key, name] of Object.entries(FILES)) files[key] = path.join(resolved, name);
  return { outDir: resolved, files };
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

export function writeArtifacts(analysis, meta, options = {}) {
  const { outDir, files } = artifactPaths(options.outDir ?? 'knuth-eye-out');
  fs.mkdirSync(outDir, { recursive: true });

  const svg = renderFlamegraph(analysis, {
    width: options.width,
    title: options.title,
    subtitle: meta.sourceLabel,
    note: meta.note,
  });
  const json = jsonReport(analysis, meta, { directory: outDir, files: FILES });

  fs.writeFileSync(files.svg, `${svg}\n`, 'utf8');
  fs.writeFileSync(files.html, htmlReport(analysis, meta, svg, { top: options.top }), 'utf8');
  fs.writeFileSync(files.md, markdownReport(analysis, meta, { top: options.top }), 'utf8');
  fs.writeFileSync(files.json, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
  fs.writeFileSync(files.folded, foldedText(analysis), 'utf8');
  fs.writeFileSync(files.speedscope, `${speedscopeText(analysis)}\n`, 'utf8');

  return { outDir, files, svg, json };
}
