/**
 * The scale-curve corpus (METHODOLOGY.md, KRN-BENCH-002): for each size, `scripts/scale-curve.ts`
 * writes that many components for every implementation, and each one's `apps/scale-curve` is built
 * cold, interleaved, as the three-way apps are. Conformance compares every size's page, every
 * component on it, so a size or build-time result at 10,000 components compares like with like.
 *
 * It reports a curve: every metric at every size, so the cost of a component is read from how a
 * measure grows, never from one point.
 *
 * The warm-up rounds run once, before the first (smallest) size: what they warm is the same at
 * every size (the toolchain, its native binaries and the dependencies read from disk), and each
 * size's generated sources are written just before it is built, so they are read from memory
 * either way. Each size is still built cold, its build folder and Vite cache removed first, for the
 * same rounds.
 */
import { SIZES, generate } from "../../../scripts/scale-curve.ts"
import { BUILD_COSTS, BUILD_METRICS, measureBuilds } from "../bench/slice.ts"
import type { BuildMetric } from "../bench/slice.ts"
import { checkConformance } from "./check-conformance.ts"
import type { Cell, Target } from "./results.ts"
import { namingIn } from "./targets.ts"

export { SIZES }

export type Outcome = "passed" | "failed" | "not run"

export type ScaleCurve = {
  cells: Cell[]
  /** Conformance at each size, keyed `scale-curve/<size>`. */
  conformance: Record<string, Outcome>
  /** Why a size's conformance gave no verdict, by the same key (`meta.conformanceFailures`). */
  failures: Record<string, string>
}

export function measureScaleCurve({
  roots,
  targets,
  sizes = [...SIZES],
  rounds,
  warmup,
  conformance = true,
  conformanceTimeout,
  measure = measureBuilds,
  write = generate,
}: {
  roots: Partial<Record<Target, string>>
  /** The targets to build, in the order a round builds them. */
  targets: readonly Target[]
  sizes?: number[]
  rounds: number
  warmup: number
  conformance?: boolean
  /** Milliseconds a size's conformance run may take (`src/check-conformance.ts`). */
  conformanceTimeout?: number
  /** What builds and what writes the components: `measureBuilds` and `generate`, unless a test. */
  measure?: typeof measureBuilds
  write?: (size: number) => void
}): ScaleCurve {
  const cells: Cell[] = []
  const checked: Record<string, Outcome> = {}
  const failures: Record<string, string> = {}
  for (const [index, size] of [...sizes].sort((a, b) => a - b).entries()) {
    write(size)
    console.error(`scale-curve: ${size} components`)
    const builds = measure({
      labels: targets.map((target) => [target, roots[target]!] as const),
      apps: ["scale-curve"],
      rounds,
      warmup: index === 0 ? warmup : 0,
    })
    for (const metric of Object.keys(BUILD_METRICS) as BuildMetric[])
      cells.push({
        tier: BUILD_COSTS.includes(metric) ? "A" : "B",
        corpus: `scale-curve/${size}`,
        scenario: "build",
        metric,
        unit: BUILD_METRICS[metric],
        labels: BUILD_COSTS.includes(metric) ? ["cold"] : ["minified"],
        samples: Object.fromEntries(
          targets.map((target) => [
            target,
            builds["scale-curve"]![target]![metric],
          ])
        ),
      })
    // The last round's builds of this size are still in place: every element of every component.
    if (!conformance) {
      checked[`scale-curve/${size}`] = "not run"
      continue
    }
    console.error(`conformance: scale-curve at ${size} components`)
    const result = checkConformance("scale-curve", {
      what: `scale-curve at ${size} components`,
      naming: namingIn(targets),
      timeout: conformanceTimeout,
    })
    checked[`scale-curve/${size}`] = result.outcome
    if (result.failure) failures[`scale-curve/${size}`] = result.failure
  }
  return { cells, conformance: checked, failures }
}
