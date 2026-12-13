/**
 * One benchmark session, as METHODOLOGY.md describes it, on one machine:
 *
 * 1. the builds (tiers A and B): every app of every implementation, cold, interleaved, after the
 *    warm-up rounds, with every round's numbers kept;
 * 2. conformance per app (fairness rule 8): the builds just made are compared element by element,
 *    and an app that does not pass is flagged in the result and the report;
 * 3. the browser (tier C) on one app, at each CPU throttling rate;
 * 4. the large-dom corpus: its app built once for its sizes (tier B), checked by conformance, and
 *    driven at each size in the browser (`bench/large-dom.ts`);
 * 5. the scale-curve corpus: generated components at each size, built cold (`src/scale-curve.ts`);
 * 5b. the editor (tier D): sessions against the language server and `kirana-style check`
 *    (`bench/editor.ts`), Kirana's alone;
 * 6. `results.json` with every raw sample and the comparisons, and `report.md` from it.
 *
 * The two files are written after every phase (`src/phases.ts`), so a session that fails, or that
 * its job's time limit stops, keeps what it measured: until the last phase is done the file says it
 * is partial (`meta.partial`: the phases planned, those done, and the one that failed with its
 * error), and `src/merge.ts` never publishes such a file as a whole session.
 *
 *   bun src/run.ts [--rounds 10] [--warmup 1] [--runtime-rounds 20] [--throttle 4,6]
 *                  [--apps web,blocks,examples] [--runtime-app web]
 *                  [--large-dom-sizes 1000,5000] [--large-dom-throttle 4] [--no-large-dom]
 *                  [--scale-curve-sizes 100,1000,10000] [--no-scale-curve]
 *                  [--no-editor] [--no-conformance] [--no-runtime] [--no-naming]
 *                  [--only-runtime | --only-large-dom | --only-scale-curve
 *                   | --only-curve-conformance | --only-previous | --only-conformance]
 *                  [--conformance-timeout 90] [--out <folder>]
 *
 * The corpus built with the naming the release does not use by default (`src/targets.ts`):
 * `kirana-hashed` from the release that made dense names the default, `kirana-dense` while they
 * were opt-in, is measured beside `kirana`; `--no-naming` leaves it out.
 *
 * `--only-previous` builds the three apps with this release and with the one before
 * (`kirana-previous`, prepared by `scripts/sync-previous.ts`), interleaved, and nothing else: this
 * release is compared with the last one on one machine, in the same rounds. Its cells are the
 * `previous/<app>` corpora, apart from the tools' `three-way/<app>`.
 *
 * `--only-conformance` builds each app once with every implementation, large-dom too, and runs
 * conformance on them (fairness rule 8), measuring nothing: conformance needs one build, not the
 * rounds, and gives no number, so it need not share the measuring session's machine or time.
 * `--only-curve-conformance` does the same for the scale curve: each size written, built once by
 * every implementation and compared.
 *
 * `--only-runtime` builds the runtime app once with every implementation and measures the browser
 * on it; `--only-large-dom` builds the large-dom app once and drives its table. Each compares the
 * implementations within its own rounds on its one machine, so it can run on a runner of its own.
 *
 * CI runs every one of these as a part of its own (`src/parts.ts`, `bench.yml`), beside the builds
 * and the editor (`--no-runtime --no-large-dom --no-scale-curve --no-conformance`), and joins the
 * files with `src/join.ts`: one runner doing them one after another took the longest part's time
 * and more, and a failure late in it cost every phase before it again.
 *
 * A conformance run that does not finish within `--conformance-timeout` minutes is stopped and
 * recorded as failed, named as timed out (`src/check-conformance.ts`).
 *
 * The folder defaults to `results/<kirana version>/<date>` at the repository root.
 */
import { appendFileSync, mkdirSync } from "node:fs"
import path from "node:path"

import {
  BUILD_COSTS,
  BUILD_METRICS,
  measureBuilds,
  overApps,
} from "../bench/slice.ts"
import type { BuildMetric } from "../bench/slice.ts"
import { measureLargeDom } from "../bench/large-dom.ts"
import type { LargeDomSamples } from "../bench/large-dom.ts"
import { measureRuntime } from "../bench/runtime.ts"
import type { RuntimeSamples } from "../bench/runtime.ts"
import {
  CONFORMANCE_TIMEOUT_MINUTES,
  checkConformance,
} from "./check-conformance.ts"
import { runPhases, writeAtomic } from "./phases.ts"
import type { Step } from "./phases.ts"
import { plan } from "./plan.ts"
import { SIZES, measureScaleCurve } from "./scale-curve.ts"
import { measureEditor } from "../bench/editor.ts"
import type { EditorSamples } from "../bench/editor.ts"
import {
  ROOT,
  corpusCommit,
  machine,
  previous as prepared,
  versions,
} from "./meta.ts"
import { renderReport } from "./report.ts"
import { missingSamples, tabulate } from "./results.ts"
import { PREVIOUS, namingIn, sessionTargets as targetsOf } from "./targets.ts"
import type {
  Cell,
  Meta,
  PartialSession,
  PhaseTime,
  Results,
  Target,
} from "./results.ts"

const args = process.argv.slice(2)
const option = (name: string, fallback: string) => {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? fallback : (args[index + 1] ?? fallback)
}
const flag = (name: string) => args.includes(`--${name}`)

const rounds = Number(option("rounds", "10"))
const warmup = Number(option("warmup", "1"))
const runtimeRounds = Number(option("runtime-rounds", "20"))
const throttles = option("throttle", "4,6").split(",").map(Number)
const runtimeApp = option("runtime-app", "web")
// 10,000 and 25,000 rows take too long for a hosted runner's session; name them here to measure them.
const largeDomSizes = option("large-dom-sizes", "1000,5000")
  .split(",")
  .map(Number)
const largeDomThrottle = Number(option("large-dom-throttle", "4"))
// A whole session, or one part of a CI session (`--only-…`, `src/plan.ts`).
const planned = plan(flag, {
  apps: option("apps", "web,blocks,examples").split(","),
  runtimeApp,
})
const onlyPrevious = planned.part === "previous"
const { apps, runtime, editor, largeDom, scaleCurve } = planned
const scaleCurveSizes = option("scale-curve-sizes", SIZES.join(","))
  .split(",")
  .map(Number)
const conformanceTimeout =
  Number(option("conformance-timeout", String(CONFORMANCE_TIMEOUT_MINUTES))) *
  60_000

const started = new Date()
const { kirana, targets } = versions()
/** The targets every step of the session measures. */
const sessionTargets = targetsOf(kirana, { naming: !flag("no-naming") })
/** The other naming's target, measured beside `kirana` in every step but the previous release's. */
const naming = onlyPrevious ? undefined : namingIn(sessionTargets)
/** The previous release `scripts/sync-previous.ts` prepared, or why it holds none. */
const previous = onlyPrevious ? prepared() : undefined
if (onlyPrevious && !previous)
  throw new Error(
    "--only-previous measures the release before: run `bun scripts/sync-previous.ts` first"
  )
/**
 * What the three apps' builds compare: the session's targets, or this release and the one before,
 * when that one builds today's corpus.
 */
const buildTargets: Target[] = !onlyPrevious
  ? sessionTargets
  : previous?.skipped === undefined
    ? ["kirana", "kirana-previous"]
    : []
const corpus = onlyPrevious ? "previous" : "three-way"
const { hardware, runner, run } = machine()
const out = path.resolve(
  ROOT,
  option(
    "out",
    path.join("results", kirana, started.toISOString().slice(0, 10))
  )
)

const roots: Record<Target, string> = {
  kirana: ROOT,
  "kirana-dense": ROOT,
  "kirana-hashed": ROOT,
  "kirana-previous": path.join(ROOT, PREVIOUS),
  stylex: path.join(ROOT, "baselines/stylex"),
  "stylex-swc": path.join(ROOT, "baselines/stylex-swc"),
  tailwind: path.join(ROOT, "baselines/tailwind"),
}

// 1. Builds.
const cells: Cell[] = []
const steps: Step[] = []
if (apps.length > 0 && buildTargets.length > 0)
  steps.push({
    phase: "builds",
    run: () => {
      // Conformance and the browser read one build of each; the rounds are for the measures.
      const once = planned.builds === "once"
      const [buildRounds, buildWarmup] = once ? [1, 0] : [rounds, warmup]
      console.error(
        `builds: ${apps.join(", ")}, ${buildWarmup} warm-up and ${buildRounds} rounds`
      )
      const builds = measureBuilds({
        labels: buildTargets.map((target) => [target, roots[target]] as const),
        apps,
        rounds: buildRounds,
        warmup: buildWarmup,
      })

      for (const metric of once
        ? []
        : (Object.keys(BUILD_METRICS) as BuildMetric[])) {
        const unit = BUILD_METRICS[metric]
        const cost = BUILD_COSTS.includes(metric)
        const tier = cost ? "A" : "B"
        // Peak memory and CPU time are recorded under Bun only (`bench/slice.ts`).
        if (
          apps.some(
            (app) => builds[app]![buildTargets[0]!]![metric].length === 0
          )
        )
          continue
        for (const app of apps) {
          cells.push({
            tier,
            corpus: `${corpus}/${app}`,
            scenario: "build",
            metric,
            unit,
            labels: cost ? ["cold"] : ["minified"],
            samples: Object.fromEntries(
              buildTargets.map((target) => [
                target,
                builds[app]![target]![metric],
              ])
            ) as Record<Target, number[]>,
          })
        }
        // The corpus total: each round's sum over the apps (for peak memory, its largest), so it
        // keeps one sample per round.
        cells.push({
          tier,
          corpus: `${corpus}/total`,
          scenario: "build",
          metric,
          unit,
          labels: cost ? ["cold"] : ["minified"],
          samples: Object.fromEntries(
            buildTargets.map((target) => [
              target,
              Array.from({ length: rounds }, (_, round) =>
                overApps(
                  metric,
                  apps.map((app) => builds[app]![target]![metric][round]!)
                )
              ),
            ])
          ) as Record<Target, number[]>,
        })
      }
    },
  })

// 2. Conformance on the builds just made.
const conformance: Meta["conformance"] = Object.fromEntries(
  (onlyPrevious ? [] : apps).map((app) => [app, "not run" as const])
)
/** Why a conformance run recorded as failed gave no verdict (`meta.conformanceFailures`). */
const conformanceFailures: Record<string, string> = {}
const check = (app: string, what = app) => {
  const checked = checkConformance(app, {
    what,
    naming,
    timeout: conformanceTimeout,
  })
  if (checked.failure) conformanceFailures[what] = checked.failure
  return checked.outcome
}
if (planned.conformance && apps.length > 0)
  steps.push({
    phase: "conformance",
    run: () => {
      for (const app of apps) {
        console.error(`conformance: ${app}`)
        conformance[app] = check(app)
      }
    },
  })

// 3. The browser.
let chrome: string | undefined
if (runtime)
  steps.push({
    phase: "runtime",
    run: async () => {
      console.error(
        `runtime: ${runtimeApp}, ${runtimeRounds} runs at ${throttles.join("×, ")}×`
      )
      const browser = await measureRuntime({
        app: runtimeApp,
        rounds: runtimeRounds,
        throttles,
        serve: true,
        naming,
      })
      chrome = browser.chrome
      const units: Record<keyof RuntimeSamples, string> = {
        scheme: "ms",
        schemeRecalcs: "count",
        hover: "ms",
        hoverRecalcs: "count",
        layout: "ms",
        framesP95: "ms",
      }
      for (const rate of throttles) {
        for (const metric of Object.keys(units) as (keyof RuntimeSamples)[]) {
          cells.push({
            tier: "C",
            corpus: `three-way/${runtimeApp}`,
            scenario: `CPU throttled ${rate}×, about ${browser.elements.kirana} elements`,
            metric,
            unit: units[metric],
            labels: [`throttle-${rate}`],
            samples: Object.fromEntries(
              sessionTargets.map((target) => [
                target,
                browser.samples[rate]![target]![metric],
              ])
            ) as Record<Target, number[]>,
            missing: Object.fromEntries(
              sessionTargets.map((target) => [
                target,
                browser.missing[rate]?.[target]?.[metric] ?? [],
              ])
            ),
          })
        }
      }
    },
  })

// 4. The large-dom corpus, after the three-way runs so it never shares a round with them.
if (largeDom)
  steps.push({
    phase: "large-dom",
    run: async () => {
      // One build for the app's sizes: its build time is not part of this corpus.
      const built = measureBuilds({
        labels: sessionTargets.map(
          (target) => [target, roots[target]] as const
        ),
        apps: ["large-dom"],
        rounds: 1,
        warmup: 0,
      })
      for (const metric of largeDom === "once"
        ? []
        : (Object.keys(BUILD_METRICS) as BuildMetric[])) {
        if (BUILD_COSTS.includes(metric)) continue
        cells.push({
          tier: "B",
          corpus: "large-dom",
          scenario: "build",
          metric,
          unit: BUILD_METRICS[metric],
          labels: ["minified"],
          samples: Object.fromEntries(
            sessionTargets.map((target) => [
              target,
              built["large-dom"]![target]![metric],
            ])
          ) as Record<Target, number[]>,
        })
      }
      if (planned.conformance) {
        console.error("conformance: large-dom")
        conformance["large-dom"] = check("large-dom")
      } else conformance["large-dom"] = "not run"
      // The browser half: the measuring session alone.
      if (largeDom === "once") return
      console.error(
        `large-dom: ${largeDomSizes.join(", ")} rows, ${runtimeRounds} rounds at ${largeDomThrottle}×`
      )
      const measured = await measureLargeDom({
        sizes: largeDomSizes,
        rounds: runtimeRounds,
        throttle: largeDomThrottle,
        serve: true,
        naming,
      })
      chrome ??= measured.chrome
      const units: Record<keyof LargeDomSamples, string> = {
        filter: "ms",
        filterRecalc: "ms",
        filterLayout: "ms",
        restore: "ms",
        restoreRecalc: "ms",
        restoreLayout: "ms",
        scrollP95: "ms",
        scrollRecalc: "ms",
        hoverRecalc: "ms",
        heap: "bytes",
      }
      for (const rows of largeDomSizes) {
        const size = measured.sizes[rows]!
        for (const metric of ["html", "classBytes"] as const)
          cells.push({
            tier: "B",
            corpus: `large-dom/${rows}`,
            scenario: "build",
            metric,
            unit: "bytes",
            labels: ["rendered"],
            samples: Object.fromEntries(
              sessionTargets.map((target) => [target, [size[metric][target]!]])
            ) as Record<Target, number[]>,
          })
        for (const metric of Object.keys(units) as (keyof LargeDomSamples)[])
          cells.push({
            tier: "C",
            corpus: `large-dom/${rows}`,
            scenario: `CPU throttled ${largeDomThrottle}×, about ${size.elements.kirana} elements`,
            metric,
            unit: units[metric],
            labels: [`throttle-${largeDomThrottle}`],
            samples: Object.fromEntries(
              sessionTargets.map((target) => [
                target,
                size.samples[target]![metric],
              ])
            ) as Record<Target, number[]>,
          })
      }
    },
  })

// 5. The scale curve, measured; or each size built once and checked.
if (scaleCurve)
  steps.push({
    phase: "scale-curve",
    run: () => {
      const checkOnly = scaleCurve === "check"
      const curve = measureScaleCurve({
        roots,
        targets: sessionTargets,
        sizes: scaleCurveSizes,
        rounds: checkOnly ? 1 : rounds,
        warmup: checkOnly ? 0 : warmup,
        conformance: planned.conformance,
        conformanceTimeout,
      })
      if (!checkOnly) cells.push(...curve.cells)
      Object.assign(conformance, curve.conformance)
      Object.assign(conformanceFailures, curve.failures)
    },
  })

// 5b. The editor: Kirana's language server and check, against their budgets.
/** Why the editor was not measured: a language server that stopped answering. */
let editorFailed: string | undefined
let measuredEditor = false
if (editor)
  steps.push({
    phase: "editor",
    run: async () => {
      console.error(`editor: ${warmup} warm-up and ${rounds} sessions`)
      const measured = await measureEditor({ rounds, warmup }).catch(
        (error: Error) => {
          editorFailed = error.message
          console.error(`editor: not measured, ${editorFailed}`)
          return undefined
        }
      )
      if (!measured) return
      measuredEditor = true
      const editorScenario = `the three apps, ${measured.files} files open, ${measured.hovers} hovers and ${measured.edits} edits a session`
      const units: Record<keyof EditorSamples, string> = {
        indexing: "ms",
        hoverP50: "ms",
        hoverP95: "ms",
        diagnosticsP50: "ms",
        diagnosticsP95: "ms",
        memoryIndexed: "bytes",
        memoryEnd: "bytes",
        check: "ms",
      }
      for (const metric of Object.keys(units) as (keyof EditorSamples)[])
        cells.push({
          tier: "D",
          corpus: "editor",
          scenario: editorScenario,
          metric,
          unit: units[metric],
          labels: [],
          samples: { kirana: measured.samples[metric] },
          missing: { kirana: measured.missing[metric] ?? [] },
        })
    },
  })

// 6. The files, after every phase: partial until the last is done.
const corpusAt = corpusCommit()
function save(partial: PartialSession | undefined, phases: PhaseTime[]) {
  const missing = missingSamples(cells)
  const results: Results = {
    meta: {
      date: started.toISOString(),
      corpusCommit: corpusAt,
      kirana,
      targets,
      hardware,
      runtime: {
        node: process.versions.node,
        bun: process.versions.bun ?? "unknown",
        ...(chrome ? { chrome } : {}),
      },
      ...(runner ? { runner } : {}),
      ...(run ? { run } : {}),
      rounds: {
        // A part that builds only once, for conformance or the browser, measured no build.
        build: apps.length > 0 && planned.builds === "measure" ? rounds : 0,
        runtime: runtime ? runtimeRounds : 0,
        warmup,
        ...(largeDom === "measure" ? { largeDom: runtimeRounds } : {}),
        ...(scaleCurve === "measure" ? { scaleCurve: rounds } : {}),
        ...(measuredEditor ? { editor: rounds } : {}),
      },
      conformance,
      ...(Object.keys(conformanceFailures).length > 0
        ? { conformanceFailures }
        : {}),
      ...(previous ? { previous } : {}),
      ...(editorFailed ? { editorFailed } : {}),
      ...(missing.length > 0 ? { missing } : {}),
      ...(planned.part ? { part: planned.part } : {}),
      ...(phases.length > 0 ? { phases } : {}),
      ...(partial ? { partial } : {}),
    },
    ...tabulate(cells),
  }
  const report = renderReport(results)
  mkdirSync(out, { recursive: true })
  writeAtomic(
    path.join(out, "results.json"),
    `${JSON.stringify(results, null, 2)}\n`
  )
  writeAtomic(path.join(out, "report.md"), report)
  // The job's summary once, at the end: the whole report, or the partial one of a failed session.
  if (process.env.GITHUB_STEP_SUMMARY && (!partial || partial.failed))
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
  console.error(
    `written: ${path.relative(ROOT, out)}/results.json and report.md${partial ? `, partial: ${partial.completed.length} of ${partial.planned.length} phases done` : ""}`
  )
}

await runPhases(steps, save)
