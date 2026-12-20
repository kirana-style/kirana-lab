# Methodology

How this lab measures Kirana against StyleX and Tailwind CSS, and what a number has to have before
anyone may quote it. Every rule here is written so that a reader can check it against a run's
`results.json`, including the numbers that do not favour Kirana.

## The corpus

One application set, written three times: a demo page (`apps/web`), shadcn/ui's blocks and the
cards inside them (`apps/blocks`) and a page per component (`apps/examples`).

| Implementation            | Where                       | Styling                                                   |
| ------------------------- | --------------------------- | --------------------------------------------------------- |
| Kirana                    | the repository root         | `@kirana-style/*` from npm, at the pinned release         |
| Kirana (dense names)      | the repository root         | the same, built with `names: "dense"` into `dist-dense`   |
| Kirana (hashed names)     | the repository root         | the same, built with `names: "hashed"` into `dist-hashed` |
| Kirana (previous release) | `baselines/kirana-previous` | the corpus copied, with the release before from npm       |
| StyleX                    | `baselines/stylex`          | `@stylexjs/stylex` with `@stylexjs/unplugin` (Babel)      |
| StyleX (SWC)              | `baselines/stylex-swc`      | the StyleX sources, compiled by `@stylexswc/unplugin`     |
| Tailwind CSS              | `baselines/tailwind`        | `tailwindcss` 4 with `@tailwindcss/vite`                  |

The markup is the same in all of them; the conformance harness proves it by comparing the computed
styles of every element, on every route, at three widths, in both colour schemes.

### large-dom: one big page

A second corpus asks what the styling costs on a page far larger than the demos: an ERP order table
(`apps/large-dom`), written once per implementation with its own components (a status badge, text
cells, a select, an icon button, and an Approve button on pending orders only). Its rows come from a
seeded generator (`src/data/orders.ts`, the same file in every implementation), so a page of
5,000 rows is the same page in every build and every run.

- **Sizes.** `?rows=` picks 1,000, 5,000, 10,000 or 25,000. A session measures **1,000 and 5,000**:
  on a hosted runner 10,000 rows take minutes per round and 25,000 take minutes to load, which
  would make a session longer than GitHub allows. `--large-dom-sizes` runs them by hand.
- **Each round** filters the table to Overdue and back to All, each timed from the click to the
  next frame with the renderer's recalculation and layout time; scrolls through it one step a
  frame, for the p95 frame time; moves the pointer across rows; and reads the heap after a garbage
  collection. Each build's page is loaded once per size, and the rounds interleave the builds.
- **Size of the page.** The HTML the server sent and the bytes of its `class` attributes, where
  an atomic stylesheet's cost moves to, beside the app's CSS and JavaScript.
- **Conformance** compares the table at 40 rows, the same rules as the other apps: its rows differ
  only in their data.

### scale-curve: the same components, more of them

A third corpus asks how the cost grows. `scripts/scale-curve.ts` writes 100, 1,000 and 10,000
components into each implementation's `apps/scale-curve` (git-ignored, written before each size
is built), and each size is built cold for the same rounds as the demos. The warm-up rounds run
once, before the first size: what they warm (the toolchain and the dependencies read from disk) is
the same at every size. The report shows every measure at every size, a curve, never one point.

- **The components.** Each is a card: a root, a title and a button. One seeded sequence decides what
  each one uses, so the first 100 are the same at every size and the shares do not change with it:
  tokens, a font size with its line height and a recipe in every one, a hover state in half, a
  breakpoint in three in ten, a relation in one in four and a runtime value in three in twenty.
- **Each in its own idiom.** Kirana with `css()`, `recipe()` and `relation()`; StyleX with
  `stylex.create()`, a variant map, a dynamic style and `stylex.when.ancestor` with a marker;
  Tailwind CSS with utilities, `cva`, an inline style and a named group. StyleX (SWC) builds the
  StyleX sources.
- **Tailwind is told where they are.** Tailwind does not scan git-ignored files, so its app's
  stylesheet adds `@source "./generated"` to the shared one: its documented way to name them.
- **Conformance** compares every size's page, every component on it, so a size or build-time result
  at 10,000 components compares like with like. In CI it is a part of its own
  (`run.ts --only-curve-conformance`): each size is written from the same seeded sequence, built
  once by every implementation and compared, while the curve's own part only builds and measures.
  A session run in one go checks each size right after that size's builds.
- **A part of its own in CI.** StyleX's Babel build of 10,000 components takes minutes each round,
  so the curve runs beside the rest of the session on a runner of its own. Its implementations are
  compared on that one machine, which the report names; `src/merge.ts` joins the files.

### The editor (tier D)

Only Kirana has a language server of its own, so tier D measures it alone, against its budgets
(hover p95 ≤ 50 ms, diagnostics ≤ 200 ms after an edit, memory ≤ 300 MB), not against another
tool. Each round is one editing session against the published `kirana-style lsp`, over stdio as
an editor speaks to it (`bench/editor.ts`): the three apps as workspace folders, every UI component
and page opened, 300 hovers at style positions in a seeded order, and 60 edits of a value and back,
each timed to the diagnostics that follow. A round records its p50 and p95, and the server's
resident memory after indexing and at the end. `kirana-style check` over the web app and the UI
package is timed cold in the same rounds. A missed budget is listed first in "Where Kirana is
behind". A request the server leaves unanswered for two minutes ends the editor's measure, and the
report says it was not measured and why; the rest of the session stands.

### StyleX, compiled two ways

StyleX has two compilers: its own Babel plugin, and the Rust compiler built on SWC
(`@stylexswc/unplugin`), which is faster. Both are measured, so a comparison with StyleX never
depends on which one a reader would pick.

- **Same sources.** `baselines/stylex-swc` holds only its Vite setup, manifest and lockfile;
  `scripts/sync-stylex-swc.ts` copies the apps and packages from `baselines/stylex` before it
  installs, so the two cannot drift apart.
- **Same options.** The Babel baseline's `useCSSLayers`, `sxPropName`, `dev` and
  `unstable_moduleResolution`, the last three under the SWC plugin's `rsOptions`.
- **Where the rules go.** Under TanStack Start nothing links the stylesheet the SWC plugin writes on
  its own, so it uses its documented `useCssPlaceholder` mode: the rules go where the shared
  `globals.css` has an `@stylex;` marker. The marker is added by a small Vite plugin in the SWC
  setup, so the file itself stays the Babel baseline's.
- **Minification.** The Babel plugin minifies its rules with Lightning CSS; the SWC plugin minifies
  the rules it injects with esbuild, its optional dependency, after Vite has minified the rest.
- **Conformance.** The SWC build is compared with the Babel build, with no exceptions: both compile
  the same sources, so any difference is the compiler's.

### Kirana, with two ways of naming

Kirana 0.2.3 added dense class names (`names: "dense"`): a production build replaces the hashes in
its class names with short codes assigned from the whole build. Kirana 0.4.0 made them the default,
and `names: "hashed"` keeps the structured names. The lab measures Kirana both ways: as published,
and built with the naming its release does not use by default (`packages/harness/src/targets.ts`).

- **Which build is the second.** From 0.4.0, `kirana-hashed`, built with `names: "hashed"`. From
  0.2.3 to 0.3.x, `kirana-dense`, built with `names: "dense"`. A session measures one of the two:
  `kirana-dense` beside a release that already writes dense names would be the same build twice.
- **Same apps, same sources.** Either is the repository root built a second time with
  `KIRANA_LAB_NAMES` set to `hashed` or `dense`. `packages/vite-config` reads it, passes it as
  `names` and writes the build to `dist-hashed` or `dist-dense`, so the two builds sit side by side
  and interleave like any two targets.
- **Conformance.** The second build is compared with Kirana as published, with no exceptions: both
  compile the same sources, so any difference is the renaming's.
- **How it reads.** The tables show its medians beside the others, and its ratios have a section of
  their own, always dense ÷ hashed whichever build is the default, so they never count as Kirana
  being behind.

### Kirana against its previous release

Two sessions run on two machines: a hosted runner's image changes from one week to the next, and
it moves every tool's numbers, as much as a release would. So a release is never compared with the
number the previous session published for the one before (rule 6): each session builds that release
too, beside this one in the same rounds, on one machine.

- **Same sources, the release before.** `scripts/sync-previous.ts` copies the three apps, the
  packages they use, the root manifest and its lockfile into `baselines/kirana-previous`, pins the
  release before the measured one (the newest earlier release on npm, pre-releases left out) and
  installs it. Every other dependency resolves as the root's does.
- **The builds only, on a runner of its own.** This release and the previous one build the three
  apps (tiers A and B), interleaved, in a job of their own (`run.ts --only-previous`), and nothing
  else: the browser, large-dom, the scale curve and the editor measure the release under test. Both
  columns of its section come from that one machine; its cells are the `previous/<app>` corpora,
  apart from the tools', and the report names its machine.
- **A release that cannot build today's corpus** (the corpus uses an API added since, or the copy
  does not install) is left out, and the report says why: the comparison is never made on part of
  the corpus.
- **Conformance** is not run for it: the previous release passed its own session, and a release that
  fixes a rendering bug renders differently on purpose. Its numbers are this release's history,
  never a comparison with another tool.
- **How it reads.** Its section, "Against the previous release", gives this release's median over
  the previous one's, with the interval, and lists any measure that is higher with confidence. It
  never counts as Kirana being behind.

## Tiers

| Tier            | What it measures                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| **A, build**    | Wall time of each app's `vite build`, cold; beside it, its peak memory and CPU time, without a verdict. |
| **B, artifact** | What the build ships: CSS and JavaScript, raw and compressed; rule and declaration counts.              |
| **C, runtime**  | What the stylesheet costs the browser: style recalculation, layout and frame times.                     |
| **D, editor**   | Kirana's language server: indexing, hover and diagnostics latency, memory; `kirana-style check` time.   |

## Fairness rules

1. **Same inputs.** Every dependency the implementations share is at one exact version
   (`versions.json`), and `scripts/fairness.ts` compares what their lockfiles actually resolved.
   Anything they cannot share is listed with its reason.
2. **Published versions.** Every implementation is measured as users install it: StyleX, Tailwind
   and Kirana from npm, at versions recorded in the result. Kirana is never measured from source.
3. **Recommended configuration.** Each uses its documented production setup, minified.
4. **Direct builds.** Each app's own `vite build`, never through a task cache.
5. **Cold builds labelled.** Caches are removed before a cold build.
6. **One machine, one session.** Every implementation a comparison sets side by side is measured on
   the same machine in the same run, in the same rounds, and numbers from different runs are never
   compared. A session in CI is several parts, each on a runner of its own (below): each part
   compares within itself, and no ratio takes one side from one part and the other from another. A
   release is set against the one before only where both were built on one machine, in the same
   rounds (the previous-release part).
7. **Feature parity.** Where one cannot express what the others do, the result says so.
8. **Correctness first.** An implementation's numbers count only if its conformance run passed.
   Conformance needs one build of each implementation and gives no number, so CI runs it as parts
   of their own beside the measuring ones, on the same commit and release (`run.ts
   --only-conformance`, and `--only-curve-conformance` for the scale curve): the builds are the
   same output, and the measures are taken whatever it finds. A session it did not pass is
   published as a prerelease, which the site never reads. A run that timed out or could not run is
   recorded as failed, with why (`meta.conformanceFailures`).
9. **Only shared applications.** An app that exists for one implementation and not the others is
   not measured.

## Statistics

- **Rounds.** At least 10 rounds per build after a warm-up, and at least 20 per runtime scenario.
- **Interleaving.** The implementations take turns within a round, so a machine that warms up or
  slows down does it to all of them.
- **Summary.** Median, p95, minimum, maximum and standard deviation, with every raw sample kept.
- **Comparison.** The ratio of medians with a bootstrapped 95 % confidence interval (fixed seed,
  10,000 resamples). The bootstrap is unpaired: each side's rounds are resampled on their own, the
  ratio of the two resampled medians is taken, and the interval is the 2.5th to 97.5th percentile
  of those ratios. A size is the same in every round, so its interval is the ratio itself, and the
  report shows it without one. A difference is reported as one only when the interval excludes 1.0;
  otherwise it is "no clear difference".
- **Nothing to divide by.** A measure that is often 0, such as style recalculation while scrolling,
  can have a median of 0, or an interval a 0 leaves unbounded. Such a cell states no ratio: its
  medians are shown, and the comparison is left out rather than written as infinity.
- **Outliers.** Never removed silently: an exclusion is listed with its reason. A round more than
  three interquartile ranges below the first quartile or above the third (Tukey's far fences, in
  cells of five rounds or more) is flagged: `outliers` on its row gives its positions in `samples`,
  and the report lists it under "Outlier rounds". A flag changes nothing: every median, range,
  interval and verdict includes the round. The far fences, not the inner ones at 1.5 ranges,
  because 10 to 20 rounds on a shared runner put about one cell in six past the inner ones.
- **Build cost beyond time.** Each build's peak memory (the largest resident set of any process in
  it) and CPU time (user and system, summed over its processes) are recorded as the system accounts
  them when the build ends. They are shown, with their ratios, and never judged: a verdict on them
  is not part of these rules yet.
- **Where the time went.** `meta.phases` gives when each phase of a run started and ended.
- **Missing samples.** A round whose interaction failed gives no sample, never a 0 or the time of
  something that did not happen. A hover that fails leaves that run's hover time, hover
  recalculations and layout (which spans the hovers) out; a `kirana-style check` that ends other
  than as a check does (exit 0, or 1 for errors reported) is not timed. Each such round is listed
  in `meta.missing` with why, every cell it belongs to says how many are missing, and the report
  lists them under "Missing samples". The medians and intervals are those of the rounds that gave
  a sample. The hovers start once the page has drawn the frame the colour-scheme switches before
  them leave owed, inside the hover's window and outside its time limit: on a slower machine that
  frame takes longer, and the hover still happens.

## A session that stops

A session writes `results.json` and `report.md` after every phase (builds, conformance, the
browser, large-dom, the scale curve, the editor), each file replaced whole. Until its last phase is
done the file carries `meta.partial`: the phases planned, those finished, and the one that failed,
with its error. So a session that fails, or that its job's time limit stops, keeps what it measured
before, and CI keeps that file even when the job fails.

A partial file is never published as a session. `src/merge.ts` refuses a session whose builds,
browser, large-dom table or scale curve is partial or missing, since Kirana's site reads them, unless
the maintainer named the large-dom table or the scale curve to publish without (below). A partial
previous release, conformance or curve conformance is left out like a part that did not run. A part
that is missing for any reason is named in `meta.missingParts` with why, and its section of the
report says so rather than disappearing: without conformance, or without the scale curve's, the
session is a prerelease (rule 8), and without the previous release its section says it was not
measured and why.

A conformance run that does not finish within its time limit (90 minutes, longer than a whole
conformance job takes) is stopped with the servers it started, and recorded as failed, named as
timed out in `meta.conformanceFailures`, as a run that could not be made is.

## A session in CI

`.github/workflows/bench.yml` runs a session as parts side by side, each a job on a runner of its
own, after one small job that settles what they measure:

| Part                | What it measures                                                                                     | `run.ts`                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `session`           | Nothing: it reads the Kirana release once (npm's `latest` unless one is named) and checks the inputs | `src/session.ts`                                                |
| `bench`             | The three apps' builds (tiers A and B) and the editor (tier D)                                       | `--no-runtime --no-large-dom --no-scale-curve --no-conformance` |
| `runtime`           | The browser (tier C) on `apps/web`, which it builds once with every implementation first             | `--only-runtime --no-conformance`                               |
| `large-dom`         | The large-dom table, built once and driven at each size                                              | `--only-large-dom --no-conformance`                             |
| `scale-curve`       | The scale curve's builds                                                                             | `--only-scale-curve --no-conformance`                           |
| `curve-conformance` | Nothing: each scale-curve size built once and compared                                               | `--only-curve-conformance`                                      |
| `previous`          | This release and the one before, the three apps' builds                                              | `--only-previous`                                               |
| `conformance`       | Nothing: each app and large-dom built once and compared                                              | `--only-conformance`                                            |

`publish` joins their files (`src/join.ts`, `src/merge.ts`), records each part's machine, and
publishes the session.

- **One release.** Every part installs the release the first job read, so a release published
  while a session runs never gives its parts different releases.
- **Comparisons stay in their part.** Each part interleaves every implementation it compares in its
  own rounds on its one machine, so a tier on a runner of its own is compared as fairly as before.
  The report names each part's machine. Since the browser and the large-dom table no longer follow
  the builds on one runner, each starts on a fresh machine whose processor may differ from the
  other parts': a change in the conditions their numbers are taken in, the same for every
  implementation in them, not in how they are measured.
- **One part again.** A part that failed is measured again on its own, while nothing else is: the
  workflow run by hand with `parts` naming it and `from-run` the failed run's id. `publish` then
  takes every other part from that run, which must have measured the same release.
- **Publishing without a part.** The site reads the browser, the large-dom table and the scale
  curve, so a session without one of them is not published. Only when the maintainer names the
  large-dom table or the scale curve (`publish-without`) is a session published without it, its
  section saying it is missing and why; the browser is never left out, since the site's headline
  reads it.

## The machine

Runs use GitHub-hosted runners, which are shared and noisy: about 16 % from one run to the next is
normal there. Interleaving and the confidence intervals are what make a single run's comparison
meaningful anyway. A dedicated machine will replace them when the project can pay for one.

## Claims

A number may be quoted only when:

1. its `results.json`, the corpus commit, the command and the machine are published with it;
2. it compares medians with confidence intervals from one machine and one session;
3. conformance passed for every implementation it compares;
4. the results that do not favour Kirana, from the same run, are published beside it;
5. numbers other projects report about themselves are labelled as theirs and never mixed in;
6. a change from one Kirana release to the next comes from one session's "Against the previous
   release", never from two sessions' numbers.
