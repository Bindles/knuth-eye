import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const staging = path.join(root, '.tmp', 'site-demo');
const demo = path.join(root, 'site', 'demo');
const site = 'https://knuth-eye-x8hmgc.freebuff.site';

fs.rmSync(staging, { recursive: true, force: true });
execFileSync(process.execPath, [path.join(root, 'bin', 'knuth-eye.mjs'), 'demo', '-o', staging, '--bundle', '--quiet'], {
  cwd: root,
  stdio: 'inherit',
});

const copy = (name) => fs.copyFileSync(path.join(staging, name), path.join(demo, name));
fs.rmSync(demo, { recursive: true, force: true });
fs.mkdirSync(demo, { recursive: true });
for (const name of ['demo.cpuprofile', 'flamegraph.svg', 'report.md', 'report.json', 'flamegraph.folded', 'speedscope.json', 'knuth-eye-profile.zip']) {
  copy(name);
}

const meta = `<meta name="description" content="The live knuth-eye demo report: four critical frames carry 83.7% of the time, with a zoomable flamegraph, run timeline, hot lines and quality notes.">
<meta name="author" content="Bindlez">
<meta name="theme-color" content="#faf6f0">
<link rel="canonical" href="${site}/demo/">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='16' fill='%2314212a'/%3E%3Ccircle cx='16' cy='16' r='8' fill='none' stroke='%23f4f1e9' stroke-width='1.5'/%3E%3Ccircle cx='16' cy='16' r='3' fill='%238fd0ad'/%3E%3C/svg%3E">
<meta property="og:type" content="website">
<meta property="og:site_name" content="knuth-eye">
<meta property="og:title" content="knuth-eye · live demo profile atlas">
<meta property="og:description" content="Four critical frames carry 83.7% of the time in this synthetic demo. Explore the graph, timeline and full profile.">
<meta property="og:url" content="${site}/demo/">
<meta property="og:image" content="${site}/assets/atlas.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="676">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="knuth-eye · live demo profile atlas">
<meta name="twitter:description" content="Four critical frames carry 83.7% of the time. Explore the graph, timeline and full profile.">
<meta name="twitter:image" content="${site}/assets/atlas.png">`;

const returnBar = `<nav class="ke-return" aria-label="knuth-eye site">
  <a class="ke-return-home" href="/">← knuth-eye project</a>
  <a href="/blog/">Launch note</a>
  <a href="https://github.com/bindlez/knuth-eye">GitHub</a>
  <span>live demo · v0.2.0</span>
</nav>
<style>
.ke-return{display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding:9px 20px;background:#14212a;color:#f4f1e9;font:12px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif}
.ke-return a{color:#dbe6e4;text-decoration:none}
.ke-return a:hover{color:#fff;text-decoration:underline}
.ke-return-home{color:#9fd6b6!important;font-weight:650}
.ke-return span{margin-left:auto;color:#8fa3a6;font:600 9.5px/1.4 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.09em;text-transform:uppercase}
@media(max-width:640px){.ke-return{gap:14px;padding:8px 14px}.ke-return span{display:none}}
</style>`;

const viewport = '<meta name="viewport" content="width=device-width, initial-scale=1">';
let html = fs.readFileSync(path.join(staging, 'report.html'), 'utf8');
if (!html.includes(viewport)) throw new Error('demo report has no viewport marker');
if (!html.includes('<body>')) throw new Error('demo report has no body marker');
html = html.replace(viewport, `${viewport}\n${meta}`);
html = html.replace('<body>', `<body>\n${returnBar}`);
fs.writeFileSync(path.join(demo, 'index.html'), html, 'utf8');

const redirect = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>knuth-eye demo · open the report</title>
<meta name="description" content="Open the live knuth-eye demo profile atlas: four critical frames, a flamegraph, timeline and quality notes.">
<meta name="robots" content="noindex">
<link rel="canonical" href="${site}/demo/">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='16' fill='%2314212a'/%3E%3Ccircle cx='16' cy='16' r='8' fill='none' stroke='%23f4f1e9' stroke-width='1.5'/%3E%3Ccircle cx='16' cy='16' r='3' fill='%238fd0ad'/%3E%3C/svg%3E">
<meta property="og:image" content="${site}/assets/atlas.png">
<meta http-equiv="refresh" content="0; url=/demo/">
</head>
<body><p><a href="/demo/">Open the knuth-eye demo</a></p></body>
</html>
`;
fs.writeFileSync(path.join(demo, 'report.html'), redirect, 'utf8');
fs.copyFileSync(path.join(root, 'docs', 'atlas.png'), path.join(root, 'site', 'assets', 'atlas.png'));
console.log(`site demo rebuilt: ${path.relative(root, path.join(demo, 'index.html'))}`);
