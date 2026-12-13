# Benchmarks

One command runs a whole session as [the methodology](../../../METHODOLOGY.md) describes it, and
writes `results.json` (every raw sample) and `report.md` (what a reader sees) into
`results/<kirana version>/<date>/`:

```bash
bun run bench                                   # 10 cold build rounds, conformance, 20 runtime runs
bun run bench --rounds 2 --warmup 0 --runtime-rounds 2 --apps web --no-conformance --no-large-dom --no-scale-curve --no-editor   # a smoke run
```

| Option                     | Default                    | What it does                                                                                                |
| -------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `--rounds`                 | `10`                       | Cold build rounds per app, interleaved                                                                      |
| `--warmup`                 | `1`                        | Rounds run first and discarded                                                                              |
| `--apps`                   | `web,blocks,examples`      | The apps built and checked                                                                                  |
| `--runtime-app`            | `web`                      | The app opened in the browser                                                                               |
| `--runtime-rounds`         | `20`                       | Browser runs per build and throttling rate                                                                  |
| `--throttle`               | `4,6`                      | CPU throttling rates                                                                                        |
| `--large-dom-sizes`        | `1000,5000`                | Row counts of the large-dom table; `10000` and `25000` by hand                                              |
| `--large-dom-throttle`     | `4`                        | Its CPU throttling rate                                                                                     |
| `--no-large-dom`           | off                        | Skip the large-dom corpus                                                                                   |
| `--scale-curve-sizes`      | `100,1000,10000`           | Component counts of the scale curve                                                                         |
| `--no-scale-curve`         | off                        | Skip the scale curve (CI's `bench` part)                                                                    |
| `--only-scale-curve`       | off                        | The scale curve alone (CI's `scale-curve` part, with `--no-conformance`)                                    |
| `--only-curve-conformance` | off                        | Each scale-curve size built once and checked, measuring nothing (CI's `curve-conformance` part)             |
| `--only-runtime`           | off                        | The runtime app built once, then the browser alone (CI's `runtime` part)                                    |
| `--only-large-dom`         | off                        | The large-dom app built once, then its table alone (CI's `large-dom` part)                                  |
| `--no-editor`              | off                        | Skip the editor (tier D)                                                                                    |
| `--no-naming`              | off                        | Leave out Kirana built with its other naming (`kirana-hashed` from 0.4.0)                                   |
| `--no-conformance`         | off                        | Skip the gate; the report then says the numbers are not to be quoted                                        |
| `--no-runtime`             | off                        | Skip the browser on the runtime app                                                                         |
| `--only-previous`          | off                        | This release and the one before, the three apps' builds alone (CI's `previous` part; `sync-previous` first) |
| `--only-conformance`       | off                        | One build of each app and large-dom, and conformance on them, measuring nothing (CI's `conformance` part)   |
| `--conformance-timeout`    | `90`                       | Minutes a conformance run may take before it is stopped and recorded as failed, timed out                   |
| `--out`                    | `results/<version>/<date>` | Where the two files go                                                                                      |

The two files are written after every phase, not only at the end: a session that fails keeps what
it measured before, in a file that says it is partial (`meta.partial`: the phases planned, those
finished, and the one that failed with its error), and the report opens with the same. A failed
build's output is printed with the error that stops the session.

CI runs a session as parts on runners of their own
([METHODOLOGY.md](../../../METHODOLOGY.md#a-session-in-ci)): `src/session.ts` first reads the
Kirana release once and checks the inputs, then `bench` runs the builds and the editor
(`--no-runtime --no-large-dom --no-scale-curve --no-conformance`) beside one `--only-…` run per
other part. `publish` finds each part's file and joins them with `src/join.ts`, which calls
`src/merge.ts`; joined by hand:
`bun src/merge.ts <bench>/results.json <runtime>/results.json <large-dom>/results.json <scale-curve>/results.json … --out <folder>`.
Each part says which it is in its file (`meta.part`). `--missing <part>=<why>` names a part the
workflow could not hand over, so the report says why its section is missing. A partial or missing
browser, large-dom table or scale curve is refused, unless `--without large-dom` or
`--without scale-curve` names it; a partial or missing previous release, conformance or curve
conformance is left out with its reason.

Its parts also run on their own, printing their raw samples as JSON:

| Script                    | Question                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `bun run bench:builds`    | What does the build cost, and what does it ship?                                                                |
| `bun run bench:runtime`   | What does the stylesheet cost the browser?                                                                      |
| `bun run bench:editor`    | What does the language server cost while editing, and `kirana-style check`?                                     |
| `bun run bench:large-dom` | What does it cost on a page of thousands of rows? Build the four `apps/large-dom` first; `--serve` starts them. |

Older results, from before this lab measured releases, are in [`results.md`](results.md).

## The build benchmark

```bash
bun run bench:builds kirana=$PWD stylex=$PWD/baselines/stylex \
  stylex-swc=$PWD/baselines/stylex-swc tailwind=$PWD/baselines/tailwind \
  --apps web,blocks,examples --rounds 10 --json builds.json
```

Builds each app from each checkout, cold and interleaved, and records every round: build time, the
build's peak memory and CPU time (under Bun, which reads a child's resource usage), CSS and
JavaScript raw, gzip and brotli, and the stylesheet's rule and declaration counts. It refuses an
app that is missing from any checkout, so a corpus is never compared against a smaller one
(fairness rule 9).

## The runtime benchmark (KRN-PERF-006)

```bash
bun run bench:runtime --serve --rounds 20 --throttle 4,6
```

Build size says nothing about the work a page does when someone uses it. A stylesheet of atoms asks
the browser to match more selectors per element than one of composed classes, and `:where()` and
relation selectors ask for more again. This measures whether that shows up.

**What it does.** Opens the same route in the Kirana, StyleX (Babel and SWC) and Tailwind builds —
the same markup, because conformance proves it — and for each:

1. grows the page by cloning its main content until it holds at least `--elements` elements (6,000 by
   default), so every build ends up within a few elements of the others;
2. learns how _that build_ switches colour scheme, by clicking the control every build has
   (`aria-label="Colour scheme"`) and recording what changed on the root element. Toggling one
   hard-coded class would invalidate the Kirana build and do nothing to the others, which is the
   trap this avoids;
3. replays that switch ten times and hovers an interactive element ten times, reading
   `RecalcStyleDuration`, `RecalcStyleCount` and `LayoutDuration` from the DevTools protocol — the
   renderer's own numbers, not anything timed from outside;
4. samples frame times across forty animation frames of the same switch, and reports p95.

The CPU is throttled (4× and 6×) because a desktop hides exactly the differences being looked for,
and rounds are interleaved across the builds so that a machine that warms up does it to all of them.

**What to prepare.** The same builds as conformance (`conformance/README.md`), and an installed
Google Chrome, which it opens by default (`KIRANA_CHROME_CHANNEL` names another channel).

**How to read it.** KRN-PERF-006 asks that Kirana's style recalculation and frame times are _not
worse_ than the StyleX port's. Treat a difference under about 10 % as noise on a shared machine:
the two produce one class per declaration and match a similar number of selectors per element, so
they should land close. A large gap in either direction is a finding worth chasing.

| Option       | Default | What it does                                                                 |
| ------------ | ------- | ---------------------------------------------------------------------------- |
| `--app`      | `web`   | Which app to open                                                            |
| `--route`    | `/`     | Which route; it must carry the toggle                                        |
| `--serve`    | off     | Start and stop the four preview servers                                      |
| `--rounds`   | `20`    | Interleaved rounds per build                                                 |
| `--throttle` | `4,6`   | CPU throttling rates                                                         |
| `--elements` | `6000`  | Grow the page to at least this many nodes                                    |
| `--naming`   | —       | `kirana-dense` or `kirana-hashed`: Kirana with its other naming, beside them |
| `--also`     | —       | `label=path/to/app`: another build, measured beside the four                 |
| `--json`     | —       | Write the samples to this file instead of printing them                      |

**Investigating a difference.** Absolute times move with whatever else the machine is doing, so two
runs cannot be compared — only the ratios within one run. To test _why_ a build is slower, build the
variant into a copy of the app and pass it with `--also`, so both are measured in the same
interleaved rounds:

```bash
cp -r apps/web /tmp/web-variant        # change one thing in /tmp/web-variant/dist
bun run bench:runtime --serve --also variant=/tmp/web-variant
```
