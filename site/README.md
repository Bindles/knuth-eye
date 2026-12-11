# knuth-eye site

The public site is plain HTML, CSS and one static Worker. No framework, no build step, no runtime dependencies.

- **Landing:** `index.html`
- **Launch note:** `blog/index.html`
- **Live demo:** `demo/` (generated)
- **404:** `404.html`
- **Worker:** `worker.mjs`
- **Deploy manifest:** `../freebuff.manifest.json`

## Rebuild the demo

Run this after a release or any demo change:

```bash
npm run site:build
```

The script runs `knuth-eye demo --bundle` into `.tmp/site-demo`, then:

1. copies the six report artifacts and the input profile into `site/demo/`;
2. adds the demo page metadata, canonical URL and the project return bar;
3. replaces `site/demo/report.html` with a small redirect to `/demo/`;
4. refreshes `site/assets/atlas.png` from `docs/atlas.png`.

The generated report is portable: its directory is `.` and its source is `demo.cpuprofile`, so no local path is published.

## Check the site

```bash
node .tmp/check-site.mjs
```

That checker is local-only and not committed. It verifies titles, descriptions, canonicals, duplicate IDs and every local link.

## Deploy

The site uses Freebuff Sites. The manifest at `../freebuff.manifest.json` points at `site/worker.mjs` and `site/` as the assets directory. The production URL is <https://knuth-eye-x8hmgc.freebuff.site/>.

The Worker adds the security headers, including a CSP that blocks the host's injected analytics beacon. The site makes no analytics calls of its own.
