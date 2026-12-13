/**
 * The shape of `results.json`: everything a run measured, with every raw sample, and the
 * comparisons computed from them. The report and Kirana's site read this file; nothing else is the
 * source of a published number.
 */
import { compareMedians, outliers, summarize } from "./stats.ts"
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
  machine?: Machine
}

/** Where a part of a CI session ran, when it was not the session's own runner (`src/merge.ts`). */
export type Machine = Pick<Meta, "hardware" | "runner" | "run"> & {
  /** The Chrome a browser part drove. */
  chrome?: string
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
  scaleCurve?: Machine
  /**
   * The machines the browser (`runtime`) and the large-dom table (`largeDom`) ran on, when a job of
   * its own measured each (`src/merge.ts`). Absent: they ran on the session's machine.
   */
  machines?: Partial<Record<"runtime" | "largeDom", Machine>>
  /**
   * The release before `kirana`, built beside it (`kirana-previous`), or why it was not: a release
   * that cannot build today's corpus, or none before it (`scripts/sync-previous.ts`).
   */
  previous?: Previous
  /** Conformance per app, run before the numbers are trusted (fairness rule 8). */
  conformance: Record<string, "passed" | "failed" | "not run">
  /**
   * Why a conformance run recorded as failed gave no verdict, by the key of `conformance`: it did
   * not finish within its time limit, or it could not run at all (`conformanceFailure`). A run
   * that found a difference has no entry here.
   */
  conformanceFailures?: Record<string, string>
  /** Why the editor (tier D) was not measured: its language server stopped answering. */
  editorFailed?: string
  /**
   * Rounds that gave no sample, by cell and implementation (`missingSamples`): an interaction that
   * failed is recorded here, never as a number. Absent when every round gave its sample.
   */
  missing?: Missing[]
  /**
   * Parts of a CI session that are not in this file, and why (`src/merge.ts`): the previous
   * release's builds, conformance or the scale curve's conformance, when their job failed or did not
   * run; the large-dom table or the scale curve, only when the session was published without them
   * on purpose (`publish-without`).
   */
  missingParts?: Partial<
    Record<
      | "largeDom"
      | "scaleCurve"
      | "curveConformance"
      | "previous"
      | "conformance",
      string
    >
  >
  /**
   * When each phase of the run started and ended (ISO times), in the order it ran them: where a
   * job's time went. A phase that failed has its end too; one still running when the file was
   * written has none.
   */
  phases?: PhaseTime[]
  /**
   * Present only on a file written before its session ended (`src/phases.ts`): the phases it
   * planned, those whose numbers are in the file, and the one that failed, with its error. A file
   * with this field is not a whole session: `src/merge.ts` refuses it as the session or the scale
   * curve, and leaves it out as the previous release or conformance, saying so.
   */
  partial?: PartialSession
  /**
   * Which part of a CI session the file is, when a job of its own measured it (`src/parts.ts`):
   * the browser, the large-dom table, the scale curve, the scale curve's conformance, the previous
   * release, or conformance; absent for the session the others join.
   */
  part?:
    | "runtime"
    | "largeDom"
    | "scaleCurve"
    | "curveConformance"
    | "previous"
    | "conformance"
}

/** The steps of a session, in the order `run.ts` runs them. */
export const PHASES = [
  "builds",
  "conformance",
  "runtime",
  "large-dom",
  "scale-curve",
  "editor",
] as const
export type Phase = (typeof PHASES)[number]

export type PhaseTime = { phase: Phase; started: string; ended?: string }

export type PartialSession = {
  planned: Phase[]
  completed: Phase[]
  /** The phase that threw and its error; absent while the session is still running. */
  failed?: { phase: Phase; error: string }
}

/** The rounds of one implementation's cell that gave no sample, each with its reason. */
export type Missing = {
  tier: Tier
  corpus: string
  scenario: string
  metric: string
  target: Target
  /** One line per round left out, "round 3: …". */
  rounds: string[]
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
  /**
   * Positions in `samples` of the rounds beyond the far fences (`outliers` in `src/stats.ts`):
   * flagged in the report, kept in every statistic. Absent when there are none.
   */
  outliers?: number[]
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

/**
 * A target without samples, or absent, was not measured: it gets no row and no comparison.
 * `missing` holds the rounds that gave no sample, with why: they are left out of `samples`, never
 * written as a number.
 */
export type Cell = Omit<Row, keyof Summary | "samples" | "target"> & {
  samples: Partial<Record<Target, number[]>>
  missing?: Partial<Record<Target, string[]>>
}

/** Every implementation's rounds that gave no sample, cell by cell, for `meta.missing`. */
export function missingSamples(cells: readonly Cell[]): Missing[] {
  return cells.flatMap(({ tier, corpus, scenario, metric, missing = {} }) =>
    TARGETS.filter((target) => (missing[target] ?? []).length > 0).map(
      (target) => ({
        tier,
        corpus,
        scenario,
        metric,
        target,
        rounds: missing[target]!,
      })
    )
  )
}

/** Rows and comparisons from measured cells, every target's samples side by side. */
export function tabulate(cells: readonly Cell[]): {
  rows: Row[]
  comparisons: Comparison[]
} {
  const rows: Row[] = []
  const comparisons: Comparison[] = []
  for (const { samples, missing: _missing, ...cell } of cells) {
    for (const target of TARGETS) {
      const list = samples[target] ?? []
      if (list.length === 0) continue
      const flagged = outliers(list)
      rows.push({
        ...cell,
        target,
        samples: list,
        ...summarize(list),
        ...(flagged.length > 0 ? { outliers: flagged } : {}),
      })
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

/**
 * Why a conformance run gave no verdict, for `meta.conformanceFailures`: `undefined` when it
 * passed or found a difference (exit 0 or 1).
 */
export function conformanceFailure({
  status,
  signal,
  timedOut,
  limit,
}: {
  status: number | null
  signal?: string | null
  timedOut?: boolean
  /** The time limit, in milliseconds. */
  limit?: number
}): string | undefined {
  if (timedOut) {
    const ms = limit ?? 0
    return `timed out: it did not finish within ${ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`}`
  }
  if (status === 0 || status === 1) return undefined
  return `could not run (${status === null ? `stopped by ${signal ?? "a signal"}` : `exit ${status}`})`
}
