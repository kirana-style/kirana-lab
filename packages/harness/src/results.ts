/**
 * The shape of `results.json`: everything a run measured, with every raw sample, and the
 * comparisons computed from them. The report and Kirana's site read this file; nothing else is the
 * source of a published number.
 */
import { compareMedians, summarize } from "./stats.ts"
import type { Ratio, Summary } from "./stats.ts"

/**
 * StyleX twice: compiled by its Babel plugin, and by the Rust (SWC) compiler. Kirana as published,
 * with the naming its release does not use by default (`src/targets.ts`): dense class names while
 * they were opt-in (`kirana-dense`), hashed ones once dense names became the default
 * (`kirana-hashed`); and at the release before (`kirana-previous`), beside Kirana alone in the
 * `previous/<app>` builds.
 */
export const TARGETS = [
  "kirana",
  "kirana-dense",
  "kirana-hashed",
  "kirana-previous",
  "stylex",
  "stylex-swc",
  "tailwind",
] as const
export type Target = (typeof TARGETS)[number]

/** Every target Kirana is compared with. */
export const OTHERS = TARGETS.filter(
  (target): target is Exclude<Target, "kirana"> => target !== "kirana"
)

export type Tier = "A" | "B" | "C" | "D"

/**
 * What `scripts/sync-previous.ts` prepared: the previous release, or why it is left out; and the
 * machine of the job that measured it, when that was not the session's (`src/merge.ts`).
 */
export type Previous = {
  kirana: string
  skipped?: string
  machine?: Pick<Meta, "hardware" | "runner" | "run">
}

export type Meta = {
  /** ISO date and time the run started. */
  date: string
  /** The lab commit the corpus was built from. */
  corpusCommit: string
  /** The Kirana release measured, from npm. */
  kirana: string
  /** Every other tool version that decides the outcome. */
  targets: Record<string, string>
  hardware: { cpu: string; cores: number; ramGb: number; os: string }
  runtime: { node: string; bun: string; chrome?: string }
  /** The runner image, on CI; absent on a developer machine. */
  runner?: string
  /** The CI run that produced the file. */
  run?: string
  /**
   * `largeDom`: the rounds at each size of the large-dom corpus; `scaleCurve`: the cold builds at
   * each size of the scale curve. Each only when the run measured it.
   */
  rounds: {
    build: number
    runtime: number
    warmup: number
    largeDom?: number
    scaleCurve?: number
    /** Editing sessions against the language server, and `kirana-style check` runs. */
    editor?: number
  }
  /** The machine the scale curve ran on, when a job of its own measured it (`src/merge.ts`). */
  scaleCurve?: Pick<Meta, "hardware" | "runner" | "run">
  /**
   * The release before `kirana`, built beside it (`kirana-previous`), or why it was not: a release
   * that cannot build today's corpus, or none before it (`scripts/sync-previous.ts`).
   */
  previous?: Previous
  /** Conformance per app, run before the numbers are trusted (fairness rule 8). */
  conformance: Record<string, "passed" | "failed" | "not run">
  /** Why the editor (tier D) was not measured: its language server stopped answering. */
  editorFailed?: string
  /**
   * Which part of a CI session the file is, when a job of its own measured it (`src/merge.ts`):
   * the scale curve, the previous release, or conformance; absent for the measuring session.
   */
  part?: "scaleCurve" | "previous" | "conformance"
}

/** One cell: an implementation's samples of one metric, in one scenario, on one corpus. */
export type Row = Summary & {
  tier: Tier
  /**
   * `three-way/web`, …, or `three-way/total` for the sum of the apps; `large-dom` for that app's
   * build, and `large-dom/<rows>` for its page at one size; `previous/web`, … for the same apps
   * built by this release and the one before.
   */
  corpus: string
  target: Target
  scenario: string
  metric: string
  unit: string
  samples: number[]
  labels: string[]
}

/** Kirana against one other implementation on one cell. */
export type Comparison = Ratio & {
  tier: Tier
  corpus: string
  scenario: string
  metric: string
  unit: string
  against: Exclude<Target, "kirana">
}

export type Results = { meta: Meta; rows: Row[]; comparisons: Comparison[] }

/** A target without samples, or absent, was not measured: it gets no row and no comparison. */
export type Cell = Omit<Row, keyof Summary | "samples" | "target"> & {
  samples: Partial<Record<Target, number[]>>
}

/** Rows and comparisons from measured cells, every target's samples side by side. */
export function tabulate(cells: readonly Cell[]): {
  rows: Row[]
  comparisons: Comparison[]
} {
  const rows: Row[] = []
  const comparisons: Comparison[] = []
  for (const { samples, ...cell } of cells) {
    for (const target of TARGETS) {
      const list = samples[target] ?? []
      if (list.length === 0) continue
      rows.push({ ...cell, target, samples: list, ...summarize(list) })
    }
    const kirana = samples.kirana ?? []
    if (kirana.length === 0) continue
    for (const against of OTHERS) {
      const other = samples[against] ?? []
      if (other.length === 0) continue
      const ratio = compareMedians(kirana, other)
      // No ratio to state (`compareMedians`): the rows still show both medians.
      if (!ratio) continue
      const { tier, corpus, scenario, metric, unit } = cell
      comparisons.push({
        tier,
        corpus,
        scenario,
        metric,
        unit,
        against,
        ...ratio,
      })
    }
  }
  return { rows, comparisons }
}

/**
 * A conformance run's exit status as its outcome. 1 is a difference it found. Any other failure
 * is a run it could not make (a build missing, a server that did not start), which says nothing
 * about the styles: it is recorded as failed, so nothing is published as passed, and named as an
 * error, so a job that goes on is not read as a verdict.
 */
export function conformanceOutcome(
  status: number | null,
  what: string,
  log: (line: string) => void = console.error
): "passed" | "failed" {
  if (status === 0) return "passed"
  if (status !== 1)
    log(
      `${process.env.GITHUB_ACTIONS ? "::error::" : ""}conformance could not run for ${what} (${status === null ? "stopped by a signal" : `exit ${status}`}): a build is missing or a server did not start. Recorded as failed.`
    )
  return "failed"
}
