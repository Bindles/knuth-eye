# knuth-eye — specification

**Version:** 0.1.0 · **Status:** complete, implemented and tested · **Normative words:**
MUST, MUST NOT, SHOULD are used in the RFC sense.

This document specifies what `knuth-eye` computes, what it accepts, what it writes, and how
it fails. The README is the tour; this is the contract.

---

## 1. Scope

`knuth-eye` is a command-line program that:

1. obtains a CPU profile (by profiling a `node`/`bun` process, or by reading a profile
   file);
2. normalizes it into weighted call stacks;
3. ranks code frames by self time and computes a **critical set** (default: the slowest 3%
   of code frames) and a **coverage set** (default: the smallest set of frames covering 97%
   of measured time);
4. emits a flamegraph, a human report and a machine-readable report;
5. optionally compares two profiles and exits nonzero when a hotspot regressed.

### Non-goals

- Statement-level or line-level attribution. A flamegraph frame is a function (or the
  leaf's source site), never a statement.
- Off-CPU analysis, allocation profiling, heap snapshots, wall-clock tracing.
- A server, database, telemetry, or a hosted service. Every artifact is a local file.
- Profiling runtimes other than Node.js and Bun. Other runtimes are supported through
  their own samplers via `analyze`.
- Reproducing the exact wall-clock of a run. Samples measure on-CPU time.

---

## 2. Terminology

| term | definition |
| --- | --- |
| **sample** | one observation of a call stack with a numeric weight |
| **weight** | sample cost: milliseconds for time profiles, counts for sample profiles |
| **stack** | ordered frames from outermost (root) to innermost (leaf) |
| **self time** | sum of weights of samples whose *leaf* is that frame |
| **inclusive time** | sum of weights of samples whose stack contains that frame |
| **code frame** | a frame with `self > 0` after exclusions |
| **critical set** | the `ceil(critical% × code frames)` frames with the largest self time |
| **coverage set** | the smallest ranked prefix whose self time reaches `coverage% × total` |
| **attributable code** | critical frames with source metadata and non-runtime names |
| **runtime** | GC, `(program)`, `(native)`, `(node internals)`, `node:` frames |
| **unknown** | frames with no source metadata (typical for folded input) |

Frame identity is the **display name** after normalization (section 3.2). Sites are not
part of frame identity; a frame may have many sites, and its reported site is the one with
the most self time.

---

## 3. Model

### 3.1 Totals

For every included sample `s` with weight `w(s) > 0`:

```
total        = Σ w(s)                        (unit: ms or samples)
sampleCount  = |{ s : included }|
codeFrames   = |{ f : self(f) > 0 }|
```

`total` is the denominator for every percentage. Idle, empty and zero-weight samples are
excluded and counted separately (3.2).

### 3.2 Normalization (ordered, per sample)

1. If `w(s)` is not finite or `w(s) <= 0`: increment `zeroWeightSamples`, skip.
2. For each frame reference in the stack, compute its display name:
   - `(root)` → dropped;
   - if `--collapse-internals` is on (default) and the name or URL starts with `node:` or
     `internal/` → `(node internals)`;
   - else if `--collapse <regex>` matches the name or URL → `(collapsed)`;
   - else the raw name, or `(anonymous)` when the name is empty.
3. Drop a name equal to the immediately preceding name in the stack (adjacent duplicates
   after step 2).
4. If no names remain: increment `emptySamples`, skip.
5. If the leaf name is `(idle)` and `--include-idle` is off: increment `idleSamples` and
   `idleWeight += w(s)`, skip.
6. Otherwise include the sample: `total += w(s)`, `sampleCount += 1`, and update the trie
   and per-name aggregates.

`(collapsed)` is never classified as runtime. `(idle)` is a runtime bucket when included.

### 3.3 Frame aggregates

For each display name, the analysis keeps:

| field | definition |
| --- | --- |
| `self` | Σ weights of samples where this name is the leaf |
| `kind` | classification of the **leaf occurrence** (last sample wins) |
| `sites` | map `url \0 line` → Σ leaf weights, with a display label |

Classification of a leaf occurrence:

- **runtime** if the name is in `{(idle), (program), (garbage collector), (node internals),
  (native)}` or its URL starts with `node:`; `(collapsed)` is explicitly not runtime;
- **unknown** if it has no URL;
- **code** otherwise.

Site labels: `file://` URLs are decoded and reduced to the basename; line numbers are
1-based in labels (`lineNumber + 1`); a missing line yields just the basename.

### 3.4 Ranking

Frames with `self > 0` are sorted by `self` descending, then by name ascending (bytewise).
Then, in this order:

```
sharePct(f)      = self(f) / total × 100
cumulativePct(f) = Σ sharePct of frames ranked at or above f
site(f)          = the site with the largest self weight (or null)
```

`cumulativePct` is inclusive across frames (it is the fraction of total time accounted for
by this frame and every hotter frame), not the frame's inclusive call time.

### 3.5 Critical set

```
criticalCount = max(1, ceil(critical% × codeFrames / 100))
critical      = the first min(criticalCount, codeFrames) ranked frames
```

Each critical frame has `critical = true`. At the default 3%, a 1-frame profile has one
critical frame; a 125-frame profile has four. A 1000-frame profile has 30.

### 3.6 Coverage set

```
target = total × coverage% / 100
knuth  = first k ranked frames such that Σ self(f₁..f_k) >= target − 1e-9
```

Every frame in the set has `knuth = true`.

```
knuthFramePct = |knuth| / codeFrames × 100
knuthTimePct  = Σ self(knuth) / total × 100
```

The tolerance `1e-9` avoids floating-point misses when the target is exactly a frame
boundary.

### 3.7 Attribution

Over the **critical set only**:

```
criticalSelf    = Σ self(critical)
criticalCode    = Σ self(f) where kind = code
criticalRuntime = Σ self(f) where kind = runtime
criticalUnknown = Σ self(f) where kind = unknown
criticalTimePct = criticalSelf / total × 100
```

```
criticalAttributablePct = criticalUnknown < criticalSelf
                          ? criticalCode / criticalSelf × 100
                          : null
criticalUnknownPct      = criticalUnknown / criticalSelf × 100
```

Consequences:

- a fully source-backed critical set reports the code/runtime split;
- a folded (source-less) critical set reports `criticalAttributablePct: null` and
  `criticalUnknownPct: 100`; no renderer may call that code;
- a mixed critical set reports the real code fraction and names the unknown fraction
  separately.

### 3.8 Verdict

Let `t = criticalTimePct`, `c = coveragePct`.

| code | condition |
| --- | --- |
| `empty` | `codeFrames == 0` (unreachable through the CLI; analyze rejects total 0) |
| `confirmed` | `t >= c − 0.05` |
| `mostly` | `t >= 80` |
| `split` | `t >= 55` |
| `diffuse` | otherwise |

`confirmed` has two headlines:

- with the defaults (`criticalPct == 3 && coveragePct == 97`):
  "the critical 3% carries X% of the time - Knuth's 97/3 rule holds."
- otherwise: "the critical 3% carries X% of the time - it clears the Y% coverage target."

The verdict also carries an advice string (what to optimize next) and, when
`0 < codeFrames < 10`, a **caveat**: the critical set is one frame, so the verdict is
indicative. The caveat MUST be rendered in console, Markdown, HTML and JSON. Renderers MUST
NOT present a caveated verdict as a measurement of Knuth's rule.

The console line `KNOTH CHECK "<model>"` uses `knuthModelLabel`:

- defaults → `97% of the time lives in 3% of the code`;
- otherwise → `<coverage>% of the time in <critical>% of the code`.

### 3.9 Slowest stacks

Included samples are sorted by weight descending (stable), then deduplicated by the exact
name sequence (joined with `U+0001`). The first 25 unique stacks are kept as
`analysis.stacks`, each with `sharePct = weight / total × 100`. All included stacks, sorted
by weight, are kept as `analysis.exportStacks` for export formats (no dedupe, no cap).

---

## 4. CLI contract

### 4.1 Invocation

```
knuth-eye run [options] -- <command...>
knuth-eye analyze [options] <profile...>
knuth-eye demo [options]
knuth-eye check [options] <current...> --baseline <baseline...>
knuth-eye help | --help | -h
knuth-eye --version | -v | version
```

`--` separates `knuth-eye` options from the profiled command. Everything after `--` is
passed to the target verbatim. Options accept `--name value` and `--name=value`; `-o` is the
only short option.

### 4.2 Common options

| option | type | default | validation |
| --- | --- | --- | --- |
| `-o, --out <dir>` | string | `./knuth-eye-out` | created recursively |
| `--width <px>` | number | `1200` | clamped to 480..8000 |
| `--critical <pct>` | number | `3` | `0 < pct <= 100` |
| `--coverage <pct>` | number | `97` | `0 < pct <= 100` |
| `--top <n>` | number | `20` | integer ≥ 1 |
| `--include-idle` | flag | off | — |
| `--no-collapse-internals` | flag | off (collapse on) | — |
| `--collapse <regex>` | string | none | must compile, else exit 2 |
| `--json` | flag | off | — |
| `--quiet` | flag | off | — |
| `--open` | flag | off | best effort |
| `--title <text>` | string | auto | — |

### 4.3 `run`

Adds `--cpu-prof --cpu-prof-dir <tmp>` and, when `--interval-us` is a positive number,
`--cpu-prof-interval <n>` before the target arguments.

- Only executables whose basename is `node`, `node.exe`, `bun` or `bun.exe` are accepted;
  anything else exits 2 with a pointer to `analyze`.
- The target MUST NOT already pass `--cpu-prof`; that exits 2.
- `--repeat <n>` runs the target `n` times in separate temp dirs and merges all collected
  profiles. n is rounded and clamped to ≥ 1.
- All `.cpuprofile` files found in each run directory are collected (sorted by name).
- The target's stdout/stderr are inherited unless `--json` is used, in which case they are
  captured and re-emitted on stderr so stdout stays pure JSON.
- The process exit code is `0` when every run exited 0; otherwise the first nonzero status
  (or `1` when the process died from a signal). The report is written either way.
- `--save-profile` copies the collected profiles to `<out>/raw` (4.x safety below).
- `--keep` preserves the temp directory; otherwise it is removed in a `finally` block.
- Metadata: `sourceLabel = "run: <command joined by spaces>"`, and `note = "<n> runs
  merged"` when `--repeat > 1`.

**`--save-profile` safety.** `<out>/raw/.knuth-eye-manifest.json` stores
`{ "tool": "knuth-eye", "savedProfiles": ["<basename>", ...] }`. Before copying, only
files listed in the previous manifest are removed; no other file in `raw` is ever deleted.
Basenames are validated (no path separators) before removal.

### 4.4 `analyze`

Reads each positional path, expanding globs in-process (Node 22+ `fs.globSync`) when the
argument contains wildcard characters. Multiple files are merged only when their units are
identical (section 5.6). Artifacts and reports are produced exactly as for `run`, with
`sourceLabel = "analyze: <n> profile(s)"`.

### 4.5 `demo`

Generates a deterministic synthetic test-suite profile, writes it to
`<out>/demo.cpuprofile`, and analyzes it with:

- `sourceLabel = "demo: synthetic test-suite profile"`;
- `formatLabel = "V8 cpuprofile (synthetic, deterministic)"`;
- `note = "synthetic data: generated to exercise knuth-eye, not measured from your code"`.

### 4.6 `check`

Positionals and `--baseline` resolution:

- with `--baseline <glob>`: all positionals are current, the baseline is the flag value;
- without it: the first positional is current, the rest are baseline.

Both sides may be globs and may expand to multiple files. Both sides are analyzed with the
same options. **Units MUST match**; a mismatch exits 2 with
`cannot compare <a> shares with <b> shares: profile both sides with the same tool and unit`.

### 4.7 Streams and artifact writing

- Artifacts are always written, including with `--json` and `--quiet`.
- Without `--json` and without `--quiet`, the human report goes to stdout.
- With `--json`, the JSON report goes to stdout and nothing else does; incidental notices
  ("raw profiles ...") go to stderr.
- With `--quiet`, only artifacts are written (plus `--json` output if both are given).
- `--open` launches the default handler for `report.html` (`explorer.exe` on Windows,
  `open` on macOS, `xdg-open` elsewhere), detached, with stdio ignored.

### 4.8 Exit codes

| code | meaning |
| --- | --- |
| `0` | success; `check` found no regression |
| `1` | `check` found a regression, or the profiled command exited nonzero |
| `2` | bad usage, unreadable/invalid profile, or an invalid option value |

### 4.9 Help and version

`help`, `--help`, `-h` print usage and exit 0. `--version`, `-v`, `version` print
`0.1.0` and exit 0. `run --version` and `check --version` are handled before validation.

---

## 5. Input formats

### 5.1 V8 `.cpuprofile`

JSON object with `nodes` (required) and either `samples` or `hitCount`s.

- Parent links come from each node's `children` array.
- A stack is built leaf → root through the parent map, reversed; a leading `(root)` frame is
  dropped. A cycle guard stops after 100,000 hops.
- Missing nodes are skipped. Names: `functionName`, else `(anonymous)` when a URL exists,
  else `(native)`.
- **Sampled path** (`samples` non-empty): if `timeDeltas` has the same length, weight is
  `timeDeltas[i] / 1000` ms; otherwise `(endTime − startTime) / 1000 / samples.length`.
  Samples with non-positive weight are skipped. If every sample is skipped, the window is
  re-expanded with uniform weights; if there are still no usable stacks, exit 2.
  Unit: **ms**.
- **Hit-count path** (no samples): `perHit = wallMs / Σ hitCount` (or 1 when the span is 0),
  weight = `hitCount × perHit`; `meta.estimated = true`. Unit: **ms**.

### 5.2 speedscope, sampled

`profiles[]` (or the object itself) each with `type: "sampled"`, `frames` (or
`shared.frames`), `samples` (arrays of frame indices), optional `weights`, optional
`startValue`/`endValue`.

- weight = `weights[i]`, else `(endValue − startValue) / samples.length`, else 1;
- multiplied by the unit factor: `milliseconds 1`, `microseconds 1e-3`, `nanoseconds 1e-6`,
  `seconds 1e3`;
- a profile with no known time unit counts as **samples**; a known one as **ms**.

### 5.3 speedscope, evented

`events[]` with `at`, `type` (`O`/`Open`, `C`/`Close`) and `frame`. Open pushes the frame;
Close removes the last occurrence (or pops). Between consecutive event timestamps, the open
stack receives `dt` (times the unit factor) as weight. Unit rules are as above.

Any other `type` exits 2 with `unsupported speedscope profile type`.

### 5.4 Folded stacks

Text, one stack per line: `frame;frame;leaf <weight>`, matching
`^(.*\S)\s+([0-9]+(?:\.[0-9]+)?)$`. Blank lines and lines starting with `#` are skipped;
other malformed lines are skipped and counted (`meta.skippedLines`). Frame names are
trimmed, empty segments dropped, and interned (one ref per distinct name). Weight must be
finite and `> 0`. Unit: **samples**.

### 5.5 Detection

After stripping a BOM and leading whitespace:

- starts with `{`/`[` → JSON: V8 if `nodes[]`, speedscope if `profiles[]`, `shared`, or
  `type` is `sampled`/`evented`; otherwise exit 2;
- otherwise → folded. Invalid JSON exits 2; unreadable files exit 2 with the OS error.

### 5.6 Merging

Multiple inputs are merged only if all units are equal; otherwise exit 2:

```
cannot merge profiles with different units (ms, samples): pass one kind of profile at a time
```

Merging concatenates stacks, sums `meta.wallMs`, records `meta.parts`, and reports
`format: "merged"`. The same rule protects `check` (section 8).

---

## 6. Pipeline

```
read → parse → merge → normalize → trie + aggregates → rank → critical → coverage
     → attribution → verdict → stacks → render (console/SVG/HTML/MD/JSON/folded/speedscope)
```

Complexity is linear in the number of samples times average stack depth for parsing and
normalization; sorting is `O(F log F)` in code frames; rendering is linear in trie nodes.
No recursion is used for analysis; the trie is walked recursively only for rendering and is
bounded by stack depth.

---

## 7. Artifacts

All artifacts are written to `--out` (created recursively). File names are fixed:

```
flamegraph.svg  report.html  report.md  report.json  flamegraph.folded  speedscope.json
```

### 7.1 `flamegraph.svg`

Standalone SVG (XML declaration, `role="img"`, `aria-labelledby` on a `<title>` and
`<desc>`), monospace font stack, background `#fffaf4`.

Geometry:

| constant | value |
| --- | --- |
| `PAD_X` | 16 |
| `ROW_H` | 18 |
| `HEADER_H` | 104 |
| `LABEL_CHAR_W` | 6.6 |
| width | clamp(`--width`, 480, 8000) |
| usable | `width − 32` |
| x-scale | `usable / total` |
| body height | `(maxDepth + 1) × 18` |
| total height | `HEADER_H + bodyHeight + 16 + 66` |

Frames:

- children are laid out left-to-right in name order; a child's width is `total(child) ×
  scale`;
- row `y = HEADER_H + depth × 18 + 1`, rect height 16, `rx=1`;
- frames narrower than 0.5 px are not drawn (their children are still laid out);
- root fill `#ded4c8`; other frames get a deterministic `hsl()` fill derived from a hash of
  the name (hue 8..51, saturation 58..79%, lightness `max(70, 93 − 4×depth)`);
- critical frames: stroke `#0b5cad`, width 1.5; others `#4b3a2c`, width 0.6, opacity 0.45;
- labels are drawn only if at least 4 columns fit; labels are truncated by **display
  columns** (CJK/emoji count 2), not code units;
- each frame group carries `data-name` and, when critical, `data-critical="1"`;
- each rect has a `<title>` tooltip: name, self time and share, kind, site, and inclusive
  time; the root tooltip has total, frame count, max depth and critical share.

Header: title, source/time/frames line, critical/coverage line, hint line, all truncated to
the width in columns. Footer: legend swatches for a frame and for the critical outline, the
"critical N% - N frames to optimize" legend, and Knuth's quote.

XML escaping covers `& < > " '` and replaces invalid control characters with U+FFFD.

### 7.2 `report.html`

Single self-contained file: inline SVG, inline CSS, inline filter script, no network
requests. Sections: header stats (code time, samples, frames, depth, critical size and
share, idle), quote and verdict (with caveat and attribution), flamegraph with a frame-name
filter (non-matches fade to 15% opacity), critical table, collapsible coverage table,
slowest stacks, footer with version and artifact names. Ranked tables are limited by
`--top`; when truncated they say so and point at `report.json`.

### 7.3 `report.md`

Title, quote, one-line headline, profile table, critical table, attribution line, Knuth
check block, coverage table, slowest stacks (at most `min(10, top)`), and a "How to read
this" section explaining self time, the critical fraction, the coverage set, verdict codes
and the caveat.

### 7.4 `report.json`

Top-level shape:

| field | type | notes |
| --- | --- | --- |
| `tool` | `{name, version}` | `name: "knuth-eye"` |
| `meta` | object | `source`, `format`, `files` (absolute input paths), `note` |
| `profile` | object | `unit`, `codeTime`, `samples`, `rawSamples`, `codeFrames`, `maxDepth`, `excluded{idleSamples, idleWeight, emptySamples, zeroWeightSamples}` |
| `knuth` | object | see below |
| `critical` | frame[] | critical frames, ranked |
| `coverage` | frame[] | coverage set, ranked |
| `top` | frame[] | first 200 ranked frames |
| `warmStacks` | stack[] | up to 25 stacks: `frames[]`, `weight`, `sharePct` |
| `artifacts` | object | `directory` (absolute) plus stable file names: `svg`, `html`, `markdown`, `json`, `folded`, `speedscope` |

`knuth` fields:

| field | type | definition |
| --- | --- | --- |
| `model` | string | `knuthModelLabel` (97/3 at defaults, otherwise the configured pair) |
| `criticalPct` | number | option used |
| `coveragePct` | number | option used |
| `criticalFrames` | int | size of the critical set |
| `criticalTimePct` | number | critical self / total × 100 |
| `criticalAttributablePct` | number \| null | code share of critical time; null when no metadata |
| `criticalUnknownPct` | number | source-less share of critical time |
| `coverageFrames` | int | size of the coverage set |
| `coverageFramePct` | number | coverage frames / code frames × 100 |
| `coverageTimePct` | number | coverage self / total × 100 |
| `verdict` | string | `confirmed \| mostly \| split \| diffuse` |
| `headline` | string | one-line verdict |
| `advice` | string | what to do next |
| `caveat` | string \| null | present when `0 < codeFrames < 10` |

Frame rows:

| field | type |
| --- | --- |
| `rank` | int (1-based) |
| `name` | string (normalized display name) |
| `kind` | `code \| runtime \| unknown` |
| `self` | number, 4 decimals |
| `selfPct` | number, 3 decimals |
| `cumulativePct` | number, 3 decimals |
| `site`, `url`, `line` | string, string, int (or null) |
| `critical` | boolean |
| `inCoverageSet` | boolean |

Numbers are rounded with half-up `Math.round` at the stated precision; non-finite values
become `null`.

### 7.5 `flamegraph.folded`

One line per exported stack: `names.join(';') + ' ' + weight`, no trailing spaces, final
newline. Weight = `max(1, round(weight × 1000))` for ms profiles (µs), or
`max(1, round(weight))` for sample profiles. Round-trips through `analyze` preserve frame
shares.

### 7.6 `speedscope.json`

speedscope schema object: `shared.frames` (deduplicated by name, first-seen order), one
`sampled` profile named `knuth-eye`, `unit` `microseconds` or `samples`, `startValue: 0`,
`endValue` = Σ weights, `samples` = frame index arrays, `weights` in the same converted
units. Single-line JSON plus a newline.

---

## 8. `check` semantics

Both analyses are indexed by frame name; the union of names is compared.

```
deltaPp = current.sharePct − baseline.sharePct
```

| set | rule |
| --- | --- |
| `regressions` | `deltaPp > 0 && deltaPp >= tolerancePp && current.sharePct >= minSharePct` |
| `improvements` | `deltaPp < 0 && deltaPp <= −tolerancePp && baseline.sharePct >= minSharePct` |
| `newCritical` | current critical names not present in the baseline critical set |
| `movers` | every name, sorted by `deltaPp` desc then name |
| `totalDeltaPct` | `(current.total − baseline.total) / baseline.total × 100`, only when units match |
| `totalRegression` | `maxTotalIncreasePct > 0 && totalDeltaPct > maxTotalIncreasePct` |
| `ok` | no regressions and no total regression |

The CLI additionally refuses a unit mismatch before comparing (exit 2). `--json` emits
`{tool, current, baseline, ...diff}`. Human output prints regressions first (max 15),
improvements (max 10), new critical frames (max 10), the total line and `PASS`/`FAIL`.

`--tolerance 0` still ignores unchanged frames because a regression requires
`deltaPp > 0`.

---

## 9. Determinism, performance, memory

- **Determinism.** Frame ties are broken by name; the demo profile is generated from fixed
  data; JSON contains no timestamps; artifact names are fixed. The same input profile and
  options produce the same numbers and the same SVG bytes.
- **Parse cost.** Folded parsing interns frame references by name, so session-wide memory is
  proportional to distinct frames plus trie nodes, not to `samples × depth`. Measured: a
  60,000 × 15-frame folded file → 120 ms parse, 84 ms analyze, 69 MB heap.
- **Rendering.** SVG size is linear in trie nodes (frames narrower than 0.5 px are skipped).
- **No recursion in analysis**; rendering recursion is bounded by `maxDepth`.
- The tool writes small text files only; it never reads the profiled process's memory.

---

## 10. Error catalog (selected)

| situation | exit | message |
| --- | --- | --- |
| unknown option | 2 | `unknown option "--x"` + `try: knuth-eye help` |
| bad numeric option | 2 | `--critical must be a number greater than 0 and at most 100` (similar per option) |
| invalid regex | 2 | `--collapse is not a valid regular expression: ...` |
| no measurable samples | 2 | `profile has no measurable samples: everything was idle, empty or zero-weight` |
| mixed merge units | 2 | `cannot merge profiles with different units (ms, samples): ...` |
| non-JSON profile that is not folded | 2 | `contains no "frame;frame count" folded stacks` |
| malformed JSON | 2 | `is not valid JSON (...)` |
| unknown JSON profile | 2 | `is an unrecognised JSON profile: expected V8 nodes[], speedscope profiles[], or shared frames[]` |
| unsupported speedscope type | 2 | `has an unsupported speedscope profile type "<type>"` |
| unreadable file | 2 | `cannot read <path>: <os error>` |
| unsupported `run` target | 2 | `run can only profile node or bun (got "<exe>")` |
| target already profiles | 2 | `the command already passes --cpu-prof; ...` |
| `check` missing side | 2 | `check needs a current profile and a baseline: ...` |
| `check` unit mismatch | 2 | `cannot compare ms shares with samples shares: ...` |
| regression | 1 | `FAIL  N frames got hotter` (or total-time reason) |

Errors are printed to stderr with a `knuth-eye:` prefix; usage errors append a `try:
knuth-eye help` hint.

---

## 11. Compatibility

- **Node.js ≥ 22** for in-process glob expansion (`fs.globSync`). Older Node works when the
  shell expands globs.
- **Bun**: `bun --cpu-prof` writes V8-format profiles; `run -- bun ...` is supported and
  tested.
- **Chrome DevTools** `.cpuprofile` exports parse as V8 profiles.
- **speedscope** sampled and evented files parse; the emitted `speedscope.json` targets the
  same schema.
- **Folded** input/output is compatible with inferno, `pprof`, `stackcollapse-*` and
  `py-spy --format folded`.

---

## 12. Test plan

`node --test test/` → **40 tests**:

| area | covered |
| --- | --- |
| formats | V8 samples/timeDeltas, hitCount fallback, idle filtering, speedscope sampled/evented units, folded parsing and skipped lines, unit-mismatch merge refusal |
| analysis | critical selection and tie-break, coverage prefix, share/cumulative math, attribution (code/runtime/unknown/mixed), verdicts and caveat, stack dedupe, idle inclusion |
| flamegraph | well-formed SVG with matching viewBox, every critical frame drawn, XML escaping, CJK/wide-label truncation, width clamping |
| compare | regression and improvement thresholds, tolerance 0, min-share, total growth on/off, unit mismatch reporting |
| report | JSON contract (model, caveat, null attribution, artifact names), `--top` truncation notes in Markdown and HTML |
| CLI end-to-end | `demo` artifacts, glob analysis, custom options copy, `run` on node, `run` of `node --test` children, target exit-code passthrough, `--save-profile` non-destructiveness, cross-unit `check` refusal, check PASS/FAIL |
| safety | `--save-profile` never deletes unlisted files; manifest contents |

---

## 13. Versioning

- Semantic versioning for the CLI and the JSON schema.
- Adding JSON fields is a minor change; renaming or removing fields is a major change.
- Artifact file names are stable within a major version.
- `report.json` carries the tool version; `report.html` and the SVG carry the version or a
  generated-by line.

## 14. Out of scope / future work

- Native `perf`/DTrace sampling (use `analyze` with folded input).
- Statement-level attribution (would require source maps and V8 position ticks).
- A diff flamegraph view (the `check` tables cover the regression use case).
- Per-format renderer modules: the report layer is intentionally one module sharing one
  row model; splitting it is a maintainability change, not a behavior change.
