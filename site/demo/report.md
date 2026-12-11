# knuth-eye report

> "We should forget about small efficiencies, say about 97% of the time: premature optimization is the root of all evil."
> -- Donald E. Knuth, *Structured Programming with go to Statements* (1974)

**The critical 3%: 4 of 125 code frames carry 83.7% of the measured time.**

## Profile

|  |  |
| --- | --- |
| source | demo: synthetic test-suite profile |
| format | V8 cpuprofile (synthetic, deterministic) |
| code time | 4.20 s |
| samples | 4,200 |
| code frames | 125 |
| max stack depth | 3 |
| idle excluded | 25 samples (24.3 ms) |
| note | synthetic data: generated to exercise knuth-eye, not measured from your code |
| sampling | ~1.00 ms (1,000 Hz) |
| wall clock | 4.23 s |
| quality | excellent (100/100) |

## Timeline

Sampled code spans **4.23 s**. The busiest 10.4% of the run holds **10.5%** of the samples.

## The critical 3%

| # | self | share | cum. | frame | site |
| --- | ---: | ---: | ---: | --- | --- |
| 1 | 1.30 s | 30.9% | 30.9% | normalizeFixtures | fixtures.mjs:118 |
| 2 | 999 ms | 23.8% | 54.7% | deepEqual | assert.mjs:64 |
| 3 | 722 ms | 17.2% | 71.9% | parseSnapshot | snapshot.mjs:203 |
| 4 | 497 ms | 11.8% | 83.7% | renderMarkup | markup.mjs:51 |

**83.7%** of measured time is inside 4 frames.

all of the critical time is attributable code.

## Knuth check

> 97% of the time lives in 3% of the code

- the critical 3% carries **83.7%** of the time
- covering 97% takes **74 frames** = **59.2%** of the code
- verdict: **mostly** - the critical 3% carries 83.7% - the time is concentrated in a handful of frames.
- advice: Optimize the 4 critical frames first. Reaching 97% takes 74 frames (59.2% of the code), but each one is individually cold.

### Frames needed for 97%

| # | self | share | cum. | frame | site |
| --- | ---: | ---: | ---: | --- | --- |
| 1 | 1.30 s | 30.9% | 30.9% | normalizeFixtures | fixtures.mjs:118 |
| 2 | 999 ms | 23.8% | 54.7% | deepEqual | assert.mjs:64 |
| 3 | 722 ms | 17.2% | 71.9% | parseSnapshot | snapshot.mjs:203 |
| 4 | 497 ms | 11.8% | 83.7% | renderMarkup | markup.mjs:51 |
| 5 | 122 ms | 2.91% | 86.6% | (node internals) | node:internal/bootstrap/realm:424 |
| 6 | 8.52 ms | 0.20% | 86.8% | fixtureParse29 | fixtureParse-29.mjs:12 |
| 7 | 8.41 ms | 0.20% | 87.0% | fixtureParse2 | fixtureParse-2.mjs:12 |
| 8 | 8.38 ms | 0.20% | 87.2% | fixtureParse13 | fixtureParse-13.mjs:12 |
| 9 | 8.36 ms | 0.20% | 87.4% | fixtureParse20 | fixtureParse-20.mjs:12 |
| 10 | 8.35 ms | 0.20% | 87.6% | fixtureParse28 | fixtureParse-28.mjs:12 |
| 11 | 8.34 ms | 0.20% | 87.8% | fixtureParse39 | fixtureParse-39.mjs:12 |
| 12 | 8.28 ms | 0.20% | 88.0% | fixtureParse11 | fixtureParse-11.mjs:12 |
| 13 | 8.27 ms | 0.20% | 88.2% | fixtureParse1 | fixtureParse-1.mjs:12 |
| 14 | 8.23 ms | 0.20% | 88.4% | fixtureParse18 | fixtureParse-18.mjs:12 |
| 15 | 8.22 ms | 0.20% | 88.6% | fixtureParse14 | fixtureParse-14.mjs:12 |
| 16 | 8.20 ms | 0.20% | 88.8% | fixtureParse38 | fixtureParse-38.mjs:12 |
| 17 | 8.19 ms | 0.19% | 89.0% | fixtureParse15 | fixtureParse-15.mjs:12 |
| 18 | 8.13 ms | 0.19% | 89.2% | fixtureParse8 | fixtureParse-8.mjs:12 |
| 19 | 8.11 ms | 0.19% | 89.4% | fixtureParse0 | fixtureParse-0.mjs:12 |
| 20 | 8.11 ms | 0.19% | 89.6% | fixtureParse26 | fixtureParse-26.mjs:12 |

_54 more frames are in report.html and report.json._

## Where the time goes

### Files

| share | self | frames | file |
| ---: | ---: | ---: | --- |
| 30.9% | 1.30 s | 1 | helpers/fixtures.mjs |
| 23.8% | 999 ms | 1 | helpers/assert.mjs |
| 17.2% | 722 ms | 1 | helpers/snapshot.mjs |
| 11.8% | 497 ms | 1 | render/markup.mjs |
| 2.91% | 122 ms | 1 | node:internal/bootstrap/realm |
| 0.20% | 8.52 ms | 1 | helpers/fixtureParse-29.mjs |
| 0.20% | 8.41 ms | 1 | helpers/fixtureParse-2.mjs |
| 0.20% | 8.38 ms | 1 | helpers/fixtureParse-13.mjs |

### Directories

| share | self | kind | directory |
| ---: | ---: | --- | --- |
| 85.3% | 3.58 s | project | test/helpers |
| 11.8% | 497 ms | project | src/render |
| 2.91% | 122 ms | runtime | node:internal/bootstrap |

### Hot lines

| share | self | frame | site |
| ---: | ---: | --- | --- |
| 30.9% | 1.30 s | normalizeFixtures | fixtures.mjs:118 |
| 23.8% | 999 ms | deepEqual | assert.mjs:64 |
| 17.2% | 722 ms | parseSnapshot | snapshot.mjs:203 |
| 11.8% | 497 ms | renderMarkup | markup.mjs:51 |
| 2.91% | 122 ms | (node internals) | node:internal/bootstrap/realm:424 |
| 0.20% | 8.52 ms | fixtureParse29 | fixtureParse-29.mjs:12 |
| 0.20% | 8.41 ms | fixtureParse2 | fixtureParse-2.mjs:12 |
| 0.20% | 8.38 ms | fixtureParse13 | fixtureParse-13.mjs:12 |

## Profile details

|  |  |
| --- | --- |
| files | 125 |
| directories | 3 |
| hot lines | 125 |
| mean stack depth | 2.971 |
| median stack depth | 3 |
| p90 stack depth | 3 |
| recursive stacks | 0 (max 0x) |
| call tree | 133 nodes, 125 leaves, max 40 children |

## Data quality

- 25 idle samples (24.3 ms) were excluded; shares describe active code.

## Inclusive time

Total self time of every subtree rooted at a frame; recursive frames can appear in several paths.

| frame | inclusive | share | self | paths |
| --- | ---: | ---: | ---: | ---: |
| runTests | 4.20 s | 100.0% | 0.00 ms | 1 |
| normalizeFixtures | 1.30 s | 30.9% | 1.30 s | 1 |
| suite: snapshot fixtures | 1.30 s | 30.9% | 0.00 ms | 1 |
| deepEqual | 999 ms | 23.8% | 999 ms | 1 |
| suite: snapshot diffs | 999 ms | 23.8% | 0.00 ms | 1 |
| parseSnapshot | 722 ms | 17.2% | 722 ms | 1 |
| suite: snapshot parse | 722 ms | 17.2% | 0.00 ms | 1 |
| renderMarkup | 497 ms | 11.8% | 497 ms | 1 |
| suite: render | 497 ms | 11.8% | 0.00 ms | 1 |
| suite: fixtures | 321 ms | 7.63% | 0.00 ms | 1 |

## Slowest stacks

| # | time | share | stack |
| --- | ---: | ---: | --- |
| 1 | 1.15 ms | 0.03% | runTests > suite: snapshot fixtures > normalizeFixtures |
| 2 | 1.15 ms | 0.03% | runTests > suite: snapshot diffs > deepEqual |
| 3 | 1.15 ms | 0.03% | runTests > suite: snapshot parse > parseSnapshot |
| 4 | 1.15 ms | 0.03% | runTests > suite: render > renderMarkup |
| 5 | 1.15 ms | 0.03% | runTests > suite: fixtures > fixtureParse18 |
| 6 | 1.15 ms | 0.03% | runTests > suite: fixtures > fixtureParse20 |
| 7 | 1.15 ms | 0.03% | runTests > suite: diffs > fixtureDiff0 |
| 8 | 1.15 ms | 0.03% | runTests > suite: fixtures > fixtureParse1 |
| 9 | 1.15 ms | 0.03% | runTests > suite: sorting > fixtureSort2 |
| 10 | 1.15 ms | 0.03% | runTests > (node internals) |

## How to read this

- **self time** is the number of samples whose innermost frame is that function: where the time is actually spent.
- **the critical %** is the top `ceil(pct% * code frames)` frames by self time - the slowest code.
- **the coverage set** is the smallest set of frames whose self time adds up to the coverage target. Knuth's rule puts the default at about 3% of the code; the report prints the real number for whatever share you ask for.
- **caveat**: profiles with fewer than 10 code frames are too small for the verdict to mean much; the report says so next to the verdict.
- **verdict codes**: confirmed >= coverage target, mostly >= 80%, split >= 55%, diffuse otherwise.
- artifacts next to this report: flamegraph.svg, report.html, report.json, flamegraph.folded (one unit = 1us), speedscope.json.

