# knuth-eye

[![CI](https://github.com/Bindles/knuth-eye/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Bindles/knuth-eye/actions/workflows/ci.yml)

**Profile. Flamegraph. Find the 3%.**

![Node 22+](https://img.shields.io/badge/node-%E2%89%A522-339933)
![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Tests](https://img.shields.io/badge/tests-55%20passing-brightgreen)
![License](https://img.shields.io/badge/license-MIT-blue)

**[Open the live profile atlas](https://knuth-eye-x8hmgc.freebuff.site/demo/)** ·
**[Read the launch note](https://knuth-eye-x8hmgc.freebuff.site/blog/)**

> "Programmers waste enormous amounts of time thinking about, or worrying about, the
> speed of noncritical parts of their programs... We should forget about small
> efficiencies, say about 97% of the time: premature optimization is the root of all
> evil. Yet we should not pass up our opportunities in that critical 3%."
> — Donald E. Knuth, *Structured Programming with go to Statements* (1974)

`knuth-eye` is a zero-dependency Node CLI that turns a CPU profile into a flamegraph and
then answers the question a flamegraph leaves you with:

> **Of all the code that ran, what is the small part actually worth optimizing — and does
> it really own the time?**

It ranks frames by **self time** (where samples actually landed), takes the slowest
`ceil(3% × code frames)` as the **critical set**, and checks Knuth's claim that this tiny
slice carries **97%** of the time. You get a verdict, an interactive profile atlas, six
artifacts, an optional one-file archive and a CI gate.

- **Zero dependencies.** Node 22+, no install step, no build, no lockfile.
- **Honest by construction.** Runtime overhead, source-less frames and tiny profiles are
  reported as what they are — never silently counted as your code.
- **Fast and deterministic.** 60,000 stacks × 15 frames: ~115 ms to parse, ~150 ms to
  analyze, ~135 ms for insights. Same profile in, same report out;
  `--bundle` produces byte-identical archives.
- **Works on real workloads.** `node --test` children, Bun profiles, speedscope exports,
  folded stacks from `perf`/`pprof`/`py-spy`.
- **A profile atlas, not just a picture.** The report is a self-contained page with a
  zoomable flamegraph, a run timeline, file/directory/hot-line rollups, inclusive time,
  stack-depth distribution, recursion and a data-quality assessment. No network, no build.
- **Built to be kept.** `report.html` embeds its own JSON (and can download it); `--bundle`
  packs every artifact plus a hashed manifest into one deterministic zip.

---

## Why this exists

A flamegraph is a beautiful answer to *where did the time go?* It is a terrible answer to
*what should I optimize?*:

- **Width is inclusive time.** A wide frame may be wide because one child is hot. The eye
  can't tell where samples actually landed without hovering every box.
- **The interesting part is small.** A real profile has 100–5,000 code frames. The 3% that
  matters is 3–150 of them, and they are scattered across the canvas.
- **Knuth's claim is testable.** "97% of the time is in 3% of the code" is a falsifiable
  hypothesis about *your* profile. Most tools never check it; this one prints the answer.

`knuth-eye` closes that loop. It reads the profile, draws the picture, and then computes:

1. **the critical set** — the top `ceil(critical% × code frames)` frames by self time;
2. **the coverage set** — the smallest prefix of frames whose self time reaches 97%;
3. **a verdict** — `confirmed`, `mostly`, `split` or `diffuse`, with advice.

```
          profile (V8 / speedscope / folded)
                        │
                        ▼
        normalize ── collapse internals, merge adjacent
          │          duplicates, drop idle, keep code frames
          ▼
     self-time trie ── one pass per sample, no recursion
          │
          ├── rank frames by self time ──► critical ceil(3% × frames)
          ├── walk ranked frames ────────► coverage set for 97%
          ├── classify frames ───────────► code / runtime / unknown
          └── dedupe stacks ─────────────► slowest single samples
                        │
                        ├── detail ──► timeline · files · directories · hot lines
                        │              inclusive time · depth · quality notes
                        ▼
     report.html (the interactive atlas) · report.json (+ insights) · report.md
     flamegraph.svg · flamegraph.folded · speedscope.json
     knuth-eye-profile.zip (--bundle)
```

---

## Quickstart

```bash
git clone https://github.com/Bindles/knuth-eye.git
cd knuth-eye

# 1. See it end to end on a deterministic synthetic test-suite profile.
node bin/knuth-eye.mjs demo
#    writes ./knuth-eye-out/{report.html,flamegraph.svg,report.md,report.json,...}

# 2. Open the report (macOS / Linux / Windows)
open knuth-eye-out/report.html      # xdg-open on Linux, start on Windows

# 3. Profile a real command — node or bun, no flags needed.
node bin/knuth-eye.mjs run -- node bench/workload.mjs

# 4. Profile a test suite; every child's cpuprofile is collected and merged.
node bin/knuth-eye.mjs run -- node --test test/

# 5. Analyze profiles you already have.
node bin/knuth-eye.mjs analyze profiles/*.cpuprofile
node bin/knuth-eye.mjs analyze stacks.folded --collapse 'node_modules'
```

Want the `knuth-eye` command on your PATH? `npm link` (still zero runtime dependencies).

---

## The demo, line by line

The demo is a deterministic synthetic profile of a small test suite: 4,200 samples,
4.2 s of code time, 125 code frames, 25 idle samples. This is the actual output:

```text
knuth-eye  -  the eye of Knuth
the 3% of code where the time actually goes

  "We should forget about small efficiencies, say about 97% of the time:
   premature optimization is the root of all evil."
   - Donald E. Knuth, Structured Programming with go to Statements (1974)

profile  knuth-eye-out\demo.cpuprofile
         V8 cpuprofile
measure  4,200 samples  -  4.20 s of code time  -  125 code frames  -  max depth 3
excluded 25 idle samples = 24.3 ms - not counted
detail   125 files  -  3 directories  -  ~1.00 ms sampling  -  quality excellent 100/100

THE CRITICAL 3%   the slowest 4 of 125 code frames, ranked by self time

     #       self     share      cum.  frame                         site
     1     1.30 s     30.9%     30.9%  normalizeFixtures             fixtures.mjs:118
     2      999 ms     23.8%     54.7%  deepEqual                     assert.mjs:64
     3      722 ms     17.2%     71.9%  parseSnapshot                 snapshot.mjs:203
     4      497 ms     11.8%     83.7%  renderMarkup                  markup.mjs:51

  83.7% of measured time is inside 4 frames.
  all of the critical time is attributable code.

KNOTH CHECK   "97% of the time lives in 3% of the code"
  the critical 3% carries 83.7% of the time
  covering 97% takes 74 frames = 59.2% of the code
  verdict: mostly  the critical 3% carries 83.7% - the time is concentrated in a handful of frames.
  Optimize the 4 critical frames first. Reaching 97% takes 74 frames (59.2% of the code), but
  each one is individually cold.

SLOWEST STACKS   the largest single samples; the last frame is self time

     #       time     share  stack
     1    1.15 ms     0.03%  runTests > suite: snapshot fixtures > normalizeFixtures
     ...
```

Read it as three facts:

- **The eye lands on four frames.** They are 3% of the code and 83.7% of the time. That is
  the "critical 3%" — do these first.
- **Knuth's 97/3 does not hold literally here.** Getting 97% needs 74 frames (59.2% of the
  code). Function-level profiles are always fatter than statement-level Knuth. The verdict
  `mostly` is the honest summary: a hot core, plus a long cold tail.
- **No excuses about GC.** Every critical frame here is attributable code, so the report
  says so. When it isn't, it says that instead.

### A real workload

`run -- node bench/workload.mjs` on this machine: 559 samples, 842 ms, 8 code frames,
one frame at 44.7%:

```text
THE CRITICAL 3%   the slowest 1 of 8 code frames, ranked by self time
     1     376 ms     44.7%     44.7%  normalizeFixtures   workload.mjs:26

KNOTH CHECK   "97% of the time lives in 3% of the code"
  verdict: diffuse  the critical 3% carries only 44.7% - the time is spread thin.
  caveat: only 8 code frames: the critical 3% is 1 frame, so read the verdict as indicative
```

Eight frames is a toy profile, and the tool says so — that is the point. On a real
workload the same pipeline runs over thousands of frames.

---

## The profile atlas

![knuth-eye profile atlas](docs/atlas.png)

The HTML report is not a rendered SVG with a table bolted on. It is a small interactive
atlas over the same analysis object, built to answer the next five questions a flamegraph
after the first one:

- **Where exactly?** Click any frame to zoom into its subtree; the breadcrumb keeps the
  path, `Esc` resets it, and `/` jumps to the search box. Hover gives self time, inclusive
  time, kind and the hot source site.
- **When?** A 48-bucket timeline shows how the sampled time moved across the run, with the
  busiest 10% highlighted. Profiles that carry no timestamps simply omit the section.
- **Which files and directories?** Self time is rolled up by source file, by directory
  (project, dependency, runtime) and by exact `file:line` leaf — the fastest route from a
  percentage to a line of code.
- **What is the whole shape?** The full-profile panel lists sampling rate, wall clock,
  stack-depth mean/median/p90, recursion, call-tree size, a data-quality grade with notes,
  a depth histogram, and inclusive time per frame.
- **Can I keep it?** Yes. The page is one offline file, embeds its own report JSON, can
  download that JSON or copy a Markdown summary, and never phones home. `--bundle` adds a
  deterministic `knuth-eye-profile.zip` with a manifest and SHA-256 for every artifact.

The page is deliberately dense but progressive: the verdict and flamegraph first, then
tables, then the full profile. Dark mode follows the OS; print styles drop the controls.

The graph never drops data silently. Call-tree subtrees below 0.005% of the profile are
folded into labelled `(N smaller frames)` bars (critical frames are never folded), so a
60,000-stack profile still writes a 581 KB page instead of a 9 MB one. Every percentage,
table and insight still describes the whole profile.

---

## How the decision is made

All of it is plain arithmetic over samples; no heuristics, no ML, no hidden weights.

**1. Self time is the unit.** Every sample is attributed to the innermost frame of its
stack. A frame's `self` is the sum of sample weights that ended there. This is what the
leaf width of a flamegraph shows, and what "the time is going here" means.

```
self(frame)        = Σ weight(samples whose innermost frame is `frame`)
share(frame)       = self(frame) / total code time × 100
cumulative(frame)  = Σ share of frames ranked above it (inclusive)
```

**2. Code frames are what you can optimize.** Frames with `self > 0` after exclusions.
Idle samples are dropped by default; `(node internals)`, `(program)`, `(garbage
collector)`, `(native)` and `node:` frames are marked **runtime**, not code.

**3. The critical set is a fixed fraction of code frames.**

```
criticalCount = max(1, ceil(critical% × codeFrames / 100))
critical      = the criticalCount frames with the largest self time
```

At the default 3%, a 125-frame profile gets 4 critical frames. The count scales with the
program, not with the clock, so "critical" means the same thing for a 50 ms script and a
50 s suite.

**4. The coverage set is the smallest prefix that reaches the target.**

Walk the frames in self-time order, adding until the sum reaches
`coverage% × total`. That gives the number of frames needed for 97% of the time — the
real-world answer to Knuth's prediction.

**5. The verdict compares the two.**

| verdict | condition | what it means |
| --- | --- | --- |
| `confirmed` | critical share ≥ coverage target | the critical slice really does own the time; Knuth's rule holds at your options |
| `mostly` | critical share ≥ 80% | a hot core; optimize it, the tail is individually cold |
| `split` | critical share ≥ 55% | a hot core plus a real tail; read the slowest stacks too |
| `diffuse` | critical share < 55% | no silver bullet; suspect I/O, GC, waiting, or a fat tail |

The `confirmed` headline says "Knuth's 97/3 rule holds" only when the options are the
defaults; with custom `--critical`/`--coverage` it says exactly what it cleared. Every
label in every artifact — console, Markdown, HTML, JSON — is derived from the same
analysis object, so a custom run never claims 97/3.

Profiles with fewer than 10 code frames get a **caveat**: the 3% set is one frame, so the
verdict is indicative, not a Knuth measurement. No silent overclaiming.

### Attribution: code, runtime, unknown

A critical set can contain three kinds of frames:

- **code** — has source metadata (URL + line); you can open it and change it.
- **runtime** — `(garbage collector)`, `(node internals)`, `(native)`, `node:` frames;
  real time, but not your function's fault.
- **unknown** — no source metadata (folded stacks typically): runtime and code cannot be
  split.

The report always states the split, and `criticalAttributablePct` is `null` when the
critical set has no metadata at all — never "100% attributable" for a profile that has no
source info.

---

## Commands

```text
knuth-eye run [options] -- <command...>      profile node/bun, then analyze
knuth-eye analyze [options] <profile...>     analyze existing profiles
knuth-eye demo [options]                     deterministic synthetic profile, end to end
knuth-eye check [options] <current> --baseline <baseline>   CI regression gate
knuth-eye help
knuth-eye --version
```

### `run` — profile a command

```bash
knuth-eye run -- node bench/workload.mjs
knuth-eye run --repeat 3 -- node bench/workload.mjs
knuth-eye run --save-profile -o .perf -- node --test test/
knuth-eye run --json -- node bench/workload.mjs > report.json
```

`run` wraps the target with V8's `--cpu-prof`, collects every `.cpuprofile` the process
(and `node --test` children) writes, merges them, analyzes them, and returns the target's
own exit code. Target output goes to stderr when `--json` is used, so stdout stays pure
JSON.

### `analyze` — read what you already have

```bash
knuth-eye analyze app.cpuprofile
knuth-eye analyze 'profiles/*.cpuprofile'
knuth-eye analyze trace.speedscope.json
knuth-eye analyze perf.folded --include-idle
```

Multiple profiles are merged, but only when they share a unit (time vs samples).

### `check` — stop a hotspot from getting hotter

```bash
# once, on main
knuth-eye run --save-profile -o .perf --quiet -- node bench/workload.mjs
cp -r .perf/raw baseline-raw

# on every pull request
knuth-eye run --save-profile -o .perf --quiet -- node bench/workload.mjs
knuth-eye check '.perf/raw/*.cpuprofile' --baseline 'baseline-raw/*.cpuprofile'
```

`check` compares each frame's **share** of total time — scale-free, so machine speed and
sample count don't matter. It fails when a frame gains at least `--tolerance` share points
and is not microscopic, or when total code time grows beyond `--max-total-increase`
percent. It also lists frames that newly entered the critical set, plus improvements.
Different units cannot be compared and are refused with a clear error.

### `demo` — the smoke test

Deterministic synthetic test-suite profile, no process spawned, no timing noise. Useful
for CI of the tool itself and for seeing the report shape immediately.

---

## Options

| option | default | meaning |
| --- | --- | --- |
| `-o, --out <dir>` | `./knuth-eye-out` | where artifacts go |
| `--width <px>` | `1200` | flamegraph width, 480..8000 |
| `--critical <pct>` | `3` | share of code frames flagged as critical |
| `--coverage <pct>` | `97` | target used for the Knuth coverage set |
| `--top <n>` | `20` | maximum rows in the ranked tables (console, Markdown, HTML) |
| `--include-idle` | off | count `(idle)` samples instead of dropping them |
| `--no-collapse-internals` | off | keep `node:internal/*` frames separate |
| `--collapse <regex>` | none | merge frames whose name or URL matches into `(collapsed)` |
| `--json` | off | print `report.json` on stdout |
| `--quiet` | off | write artifacts without printing the report |
| `--open` | off | open `report.html` in the default browser |
| `--title <text>` | auto | flamegraph title |
| `--bundle` | off | also write `knuth-eye-profile.zip` with a manifest |
| `--repeat <n>` | `1` | `run`: profile n times and merge |
| `--interval-us <n>` | `1000` | `run`: sampling interval in microseconds |
| `--save-profile` | off | `run`: copy collected cpuprofiles into `<out>/raw` |
| `--keep` | off | `run`: keep the temporary profile directory |
| `--baseline <glob>` | — | `check`: profile(s) to compare against |
| `--tolerance <pp>` | `3` | `check`: share points that count as a regression |
| `--min-share <pct>` | `0.5` | `check`: ignore frames below this current share |
| `--max-total-increase <pct>` | `25` | `check`: fail if total code time grows this much (`0` disables) |

`--save-profile` is non-destructive: it records what it saved in
`<out>/raw/.knuth-eye-manifest.json` and only ever deletes those files. A baseline you put
next to a run is safe.

---

## What it reads

| input | produced by | unit |
| --- | --- | --- |
| V8 `.cpuprofile` | `node --cpu-prof`, `bun --cpu-prof`, Chrome DevTools, `knuth-eye run` | ms from `timeDeltas`, or estimated from `hitCount` |
| speedscope JSON | [speedscope](https://www.speedscope.app) "Save file", sampled or evented | ms if the file's unit is time, else samples |
| folded stacks | `stackcollapse-perf.pl`, `pprof -traces`, `py-spy`, any `frame;frame;leaf 12` file | samples |

The folded parser interns frame names, so a 60,000-stack × 15-frame file costs ~69 MB of
heap, not hundreds. Profiles with no `samples` array fall back to `hitCount`. Evented
speedscope is replayed into intervals. Anything else that is neither V8, speedscope nor
folded is rejected with a specific message.

To profile another runtime, use its own sampler and hand the result to `analyze`:

```bash
py-spy record --format speedscope -o out.json -- python bench.py && knuth-eye analyze out.json
perf record -g -- node bench/bundle.js && perf script | stackcollapse-perf.pl > out.folded
knuth-eye analyze out.folded
```

---

## What it writes

Six artifacts per run, all in `--out`; add `--bundle` for a seventh:

| file | what it is |
| --- | --- |
| `flamegraph.svg` | standalone flamegraph: kind colours, hover for self/inclusive time and site, critical frames outlined, timeline strip and quality footer |
| `report.html` | the interactive profile atlas: zoomable flamegraph, search, timeline, file/directory/hot-line rollups, critical and coverage tables, stacks and the full profile panel |
| `report.md` | the same report as Markdown, including the new profile detail, quality and inclusive-time sections |
| `report.json` | machine-readable report: profile, Knuth model, frames, stacks, `insights`, artifact names. The demo records `.` as the artifact directory, so it is portable. |
| `flamegraph.folded` | collapsed stacks for inferno / pprof / any flamegraph tool (1 unit = 1 µs for time, 1 sample otherwise) |
| `speedscope.json` | drag onto <https://www.speedscope.app> |
| `knuth-eye-profile.zip` | `--bundle`: all of the above plus `manifest.json` (versions, verdict, byte counts, SHA-256), deflated and reproducible |

`report.json` is the contract for dashboards and bots:

```json
{
  "schema": "knuth-eye/report/1",
  "tool": { "name": "knuth-eye", "version": "0.2.0" },
  "profile": {
    "unit": "ms",
    "codeTime": 4200.944,
    "samples": 4200,
    "codeFrames": 125,
    "maxDepth": 3,
    "excluded": { "idleSamples": 25, "idleWeight": 24.3, "emptySamples": 0, "zeroWeightSamples": 0 }
  },
  "knuth": {
    "model": "97% of the time lives in 3% of the code",
    "criticalPct": 3,
    "coveragePct": 97,
    "criticalFrames": 4,
    "criticalTimePct": 83.717,
    "criticalAttributablePct": 100,
    "criticalUnknownPct": 0,
    "coverageFrames": 74,
    "coverageFramePct": 59.2,
    "verdict": "mostly",
    "caveat": null
  },
  "critical": [
    { "rank": 1, "name": "normalizeFixtures", "kind": "code", "self": 1299.4, "selfPct": 30.921, "site": "fixtures.mjs:118", "critical": true }
  ],
  "coverage": [
    { "rank": 1, "name": "normalizeFixtures", "kind": "code", "selfPct": 30.921, "inCoverageSet": true }
  ],
  "top": [
    { "rank": 1, "name": "normalizeFixtures", "selfPct": 30.921 }
  ],
  "warmStacks": [
    { "frames": ["runTests", "normalizeFixtures"], "weight": 1.15, "sharePct": 0.027 }
  ],
  "insights": {
    "counts": { "files": 125, "directories": 3, "sites": 125, "unknownFiles": 0, "unknownSelf": 0 },
    "quality": {
      "score": 100, "grade": "excellent", "metadataPct": 100, "codePct": 97.086,
      "runtimePct": 2.914, "unknownPct": 0, "samplingIntervalMs": 1, "samplingHz": 1000,
      "notes": [{ "level": "info", "text": "25 idle samples (24.3 ms) were excluded; shares describe active code." }]
    },
    "timeline": {
      "durationMs": 4225.276, "bucketMs": 88.027,
      "hot": { "startPct": 4.167, "endPct": 14.583, "sharePct": 10.496 }
    },
    "files": [{ "label": "helpers/fixtures.mjs", "self": 1298.956, "sharePct": 30.921, "frames": 1, "criticalFrames": 1 }],
    "directories": [{ "name": "test/helpers", "kind": "project", "self": 3581.8, "sharePct": 85.262, "frames": 123 }],
    "hotSites": [{ "frame": "normalizeFixtures", "site": "fixtures.mjs:118", "self": 1298.956, "sharePct": 30.921, "critical": true }],
    "inclusive": [{ "name": "runTests", "total": 4200.944, "sharePct": 100, "self": 0, "occurrences": 1 }],
    "depth": { "mean": 2.971, "median": 3, "p90": 3, "max": 3 },
    "tree": { "nodes": 133, "leaves": 125, "branches": 8, "maxChildren": 40 },
    "recursion": { "stacks": 0, "repeatedFrames": 0, "maxRepeat": 0 }
  },
  "artifacts": {
    "directory": ".",
    "svg": "flamegraph.svg", "html": "report.html", "markdown": "report.md",
    "json": "report.json", "folded": "flamegraph.folded", "speedscope": "speedscope.json",
    "bundle": null
  }
}
```

Frame rows and the `insights` arrays are abbreviated here; the full field-by-field contract,
including every insight field, the zip manifest and the SVG geometry, is in
**[SPEC.md](SPEC.md)**.

---

## Reading the atlas

- **Width is still inclusive time.** A frame is as wide as all samples that passed through
  it. Click to zoom into a subtree; `Esc` resets; `/` focuses search; `Enter` zooms to the
  first match.
- **The critical set is outlined in blue.** Hover reports this frame's self time, its
  inclusive time, its kind and its hottest source site.
- **Search dims non-matches but keeps the context visible** (28% opacity), so you can see
  where a frame sits in the call tree.
- **The timeline** answers *when*: 48 buckets across the sampled span, with the busiest 10%
  shaded. V8 and time-based speedscope profiles have timestamps; folded stacks do not.
- **Files, directories and hot lines** are the same self time grouped three ways. The hot
  lines table is usually the fastest path from "30.9%" to a specific line.
- **The tables rank by self time**, because that is the optimizable part. Inclusive time is
  in the tooltip, in the full-profile table, and aggregated per frame name in JSON.
- **The coverage table** answers "how much code do I need for 97%?" — sort-free, already
  in order.
- **The data-quality panel** tells you when to distrust the percentages: few samples, a
  coarse interval, missing source metadata, heavy runtime overhead or a diffuse profile.

---

## CI: catch a hotter hotspot

```yaml
- run: node bin/knuth-eye.mjs run --save-profile -o .perf --quiet -- node bench/workload.mjs
- run: node bin/knuth-eye.mjs check '.perf/raw/*.cpuprofile' --baseline 'baseline-raw/*.cpuprofile'
```

Exit `0` = no frame gained 3 share points and total time stayed within +25%.
Exit `1` = regression (or the profiled command failed).
Exit `2` = bad usage or unreadable profile.

`check --json` emits the whole diff (`regressions`, `improvements`, `newCritical`,
`movers`, totals) for dashboards.

---

## Performance and determinism

Measured on this machine (Node 26, Windows):

| workload | result |
| --- | --- |
| folded profile, 60,000 stacks × 15 frames | 115 ms parse, 150 ms analyze, 136 ms insights |
| the same 60k profile, full atlas + bundle | ~4 s, 581 KB HTML, 2.8 MB zip |
| demo profile (4,200 samples, 125 frames) | ~0.1 s end to end, artifacts included |
| demo atlas | 127 KB HTML, 55 KB SVG, 48 KB zip with all seven artifacts |
| test suite | 54 tests in ~2.6 s, including real `run` end-to-end profiles |

Determinism: frame ordering breaks ties by name, the demo profile is generated from fixed
data, artifact file names are stable, the JSON contains no timestamps, and zip entries use a
fixed DOS timestamp. The same profile and options produce the same numbers, the same SVG
bytes and the same zip bytes; for `analyze` and `run`, only the absolute output directory
recorded in `report.json` changes when you write somewhere else. The demo records `.` and
`demo.cpuprofile`, so its report is portable and free of local paths.

---

## Design principles

1. **Self time is the truth.** Inclusive time flatters callers; self time points at work.
2. **Make the hypothesis testable.** Every report prints the critical share and the real
   coverage set, so you can see when Knuth's 97/3 does not hold.
3. **Never fake attribution.** Runtime, source-less and idle time are named and separated.
4. **Zero dependencies.** A profiler wrapper should not need a package manager. No
   telemetry, no network, no background processes.
5. **One analysis object, many renderers.** Console, Markdown, HTML and JSON all read the
   same numbers, so they cannot drift. The atlas adds detail, never a second calculation.
6. **Progressive disclosure.** The verdict is one screen; evidence is one click away. Every
   chart has a table, every percentage has a site, and every caveat sits next to its claim.

---

## Limits (on purpose)

- **Function-level, not statement-level.** Knuth's 97/3 is about statements; a flamegraph
  draws functions. That is exactly why the coverage set is printed next to the prediction
  instead of pretending it is always 3%.
- **Sampling is statistical.** Default 1 ms intervals; short runs (a few hundred samples)
  are coarse. `--repeat` and `--interval-us` help.
- **`run` profiles node and bun only.** Everything else goes through `analyze`.
- **Folded input has no source sites or wall time**, so sites are empty and totals are
  counts.
- **Tiny profiles are caveated**, not overclaimed: under 10 code frames the verdict is
  indicative.
- **Timeline needs timestamps.** V8 and time-based speedscope profiles have them; folded
  stacks do not, so the timeline section is omitted rather than faked.
- **The atlas is a big HTML file by design**, because it embeds the report, the call tree
  and the frame metadata. Sub-0.005% subtrees are grouped for the graph, and `--bundle`
  deflates everything into one small archive.
- **No server, no storage, no telemetry.** Static files only.

---

## FAQ

**Why self time and not inclusive time?**
Inclusive time says "this call path was on the stack"; self time says "the CPU was here".
Optimization changes the second one. The flamegraph width already encodes the first.

**Why does 97% need 59% of the code in the demo?**
Function granularity plus a long tail of small helpers. The tool's job is to show that
honestly, not to make the number pretty.

**Does it work with Bun?**
Yes: Bun writes V8-format cpuprofiles, and `run -- bun ...` collects them like Node's.

**Can I use it on a profile from another machine?**
Yes — `analyze` is offline and deterministic. Paths and sites come from the profile.

**How do I share a profile with a teammate?**
Send `report.html`: it is self-contained and opens offline. For a complete evidence pack,
run with `--bundle` and send the zip (artifacts plus a manifest with SHA-256 for each file).

**What is the timeline actually measuring?**
Sample weights placed at their timestamp from the profile timebase, binned into 48 buckets.
It shows when code time was spent, not wall-clock latency; the busiest 10% window is
highlighted.

**What about async, I/O and waiting?**
Samples only cover on-CPU time. A `diffuse` verdict with little code time often means the
bottleneck is off-CPU; the slowest stacks and the runtime share point you there.

**Why Node 22+?**
`fs.globSync` expands globs in-process. Older Node works if your shell expands the globs.

---

## Tests and layout

```bash
npm test          # node --test test/   (54 tests)
npm run demo
npm run site:build    # regenerate site/demo from the current CLI
npm run profile:bench
```

```
bin/knuth-eye.mjs     CLI entry point
src/
  args.mjs            option parser (long/short, typed, strict)
  formats.mjs         V8 / speedscope / folded parsers + merge
  analysis.mjs        normalization, trie, ranking, critical/coverage, verdict
  insights.mjs        timeline, files/directories/hot lines, inclusive, depth, quality
  flamegraph.mjs      standalone SVG renderer with timeline strip
  html.mjs            the self-contained interactive profile atlas
  report.mjs          console, Markdown and JSON renderers
  compare.mjs         baseline diff and PASS/FAIL formatting
  zip.mjs             deterministic deflate zip writer for --bundle
  artifacts.mjs       artifact writing (SVG, HTML, MD, JSON, folded, speedscope, zip)
  run.mjs             V8 --cpu-prof wrapper for node/bun
  demo.mjs            deterministic synthetic profile
  util.mjs            formatting, display-column widths, escaping
test/                 analysis, formats, flamegraph, compare, CLI end-to-end
bench/                small workloads used by the demo/tests
```

Tests cover: all three input formats and their timelines, merging rules, ordering and
tie-breaks, critical and coverage math, attribution, verdicts and caveats, file/directory/
hot-line rollups, inclusive time, depth and recursion, quality diagnostics, SVG geometry and
escaping (including CJK labels), the HTML shell (embedded data, no external requests), the
JSON contract, zip round-trip and reproducibility, `--top`, compare semantics, save-profile
safety, cross-unit refusal, and real `run` end-to-end profiles of node and `node --test`
children.

---

## Spec

The full specification — model, formulas, CLI contract, input/output formats, JSON schema,
SVG geometry, error catalog and test matrix — lives in **[SPEC.md](SPEC.md)**.

## License

MIT. See [LICENSE](LICENSE).
