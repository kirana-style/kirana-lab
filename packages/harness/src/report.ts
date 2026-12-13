/**
 * `report.md` from `results.json`: what a reader sees of a run. It states the machine and the
 * versions first, then where Kirana is behind, then every table, then how to read them. A number
 * appears here only as `results.json` has it, and a difference is called one only when its
 * confidence interval excludes 1.0; there are no medals.
 */
import { BUDGETS } from "../bench/editor.ts"
import { OTHERS, TARGETS } from "./results.ts"
import type {
  Comparison,
  Machine,
  Missing,
  Results,
  Row,
  Target,
  Tier,
} from "./results.ts"

/** Every measure a report shows, in order, with how it reads. Lower is better for all of them. */
/**
 * `judged: false` marks a count shown for what it is, with no verdict: an atomic stylesheet always
 * holds more, smaller rules than one of composed classes, and what that costs is already measured
 * by the sizes and the browser times.
 */
export const MEASURES: Record<
  string,
  { label: string; tier: Tier; judged?: false }
> = {
  build: { label: "Build, cold", tier: "A" },
  buildMemory: { label: "Build, peak memory", tier: "A", judged: false },
  buildCpu: { label: "Build, CPU time", tier: "A", judged: false },
  cssRaw: { label: "CSS", tier: "B" },
  cssGzip: { label: "CSS, gzip", tier: "B" },
  cssBrotli: { label: "CSS, brotli", tier: "B" },
  jsRaw: { label: "JavaScript", tier: "B" },
  jsGzip: { label: "JavaScript, gzip", tier: "B" },
  totalGzip: { label: "CSS + JavaScript, gzip", tier: "B" },
  rules: { label: "Style rules", tier: "B", judged: false },
  declarations: { label: "Declarations", tier: "B", judged: false },
  scheme: { label: "Colour-scheme switch, style recalc", tier: "C" },
  schemeRecalcs: { label: "Colour-scheme switch, recalcs", tier: "C" },
  hover: { label: "Hover, style recalc", tier: "C" },
  hoverRecalcs: { label: "Hover, recalcs", tier: "C" },
  layout: { label: "Layout", tier: "C" },
  framesP95: { label: "Frame time, p95", tier: "C" },
  html: { label: "HTML", tier: "B" },
  classBytes: { label: "`class` attributes", tier: "B" },
  filter: { label: "Filter, to the next frame", tier: "C" },
  filterRecalc: { label: "Filter, style recalc", tier: "C" },
  filterLayout: { label: "Filter, layout", tier: "C" },
  restore: { label: "Every row again, to the next frame", tier: "C" },
  restoreRecalc: { label: "Every row again, style recalc", tier: "C" },
  restoreLayout: { label: "Every row again, layout", tier: "C" },
  scrollP95: { label: "Scroll, frame time p95", tier: "C" },
  scrollRecalc: { label: "Scroll, style recalc", tier: "C" },
  hoverRecalc: { label: "Hover across rows, style recalc", tier: "C" },
  heap: { label: "JavaScript heap", tier: "C" },
  indexing: { label: "Indexing the workspace", tier: "D" },
  hoverP50: { label: "Hover, p50", tier: "D" },
  hoverP95: { label: "Hover, p95", tier: "D" },
  diagnosticsP50: { label: "Diagnostics after an edit, p50", tier: "D" },
  diagnosticsP95: { label: "Diagnostics after an edit, p95", tier: "D" },
  memoryIndexed: { label: "Memory, indexed", tier: "D" },
  memoryEnd: { label: "Memory, at the end", tier: "D" },
  check: { label: "kirana-style check", tier: "D" },
}

/** The editor's measures, against the language server's budgets: each a row with its verdict. */
function editorTable(results: Results): { lines: string[]; missed: string[] } {
  const rows = results.rows.filter((row) => row.tier === "D")
  const absent = (results.meta.missing ?? []).filter(
    (entry) => entry.tier === "D"
  )
  const missed: string[] = []
  const lines = rows.map((row) => {
    const budget = BUDGETS[row.metric as keyof typeof BUDGETS]
    const over = budget !== undefined && row.median > budget
    if (over)
      missed.push(
        `- **${MEASURES[row.metric]?.label ?? row.metric}**, in the editor: ${formatValue(row.median, row.unit)}, over its ${formatValue(budget, row.unit)} budget.`
      )
    return `| ${MEASURES[row.metric]?.label ?? row.metric} | ${cell(
      row,
      absent.find((entry) => entry.metric === row.metric)
    )} | ${budget === undefined ? "–" : `≤ ${formatValue(budget, row.unit)}${over ? " **missed**" : ""}`} |`
  })
  const failed = results.meta.editorFailed
  return {
    lines:
      rows.length === 0 && absent.length === 0
        ? failed
          ? [
              "## In the editor",
              "",
              `Kirana's own language server was not measured: ${failed}.`,
              "",
            ]
          : []
        : [
            "## In the editor",
            "",
            `Kirana's own language server${rows[0] ? `, ${rows[0].scenario},` : ""} against its budgets; no other tool here has one. Each cell is the median of the sessions.`,
            "",
            "| Measure | Kirana | Budget |",
            "| --- | --- | --- |",
            ...lines,
            ...absent
              .filter(
                (entry) => !rows.some((row) => row.metric === entry.metric)
              )
              .map(
                (entry) =>
                  `| ${MEASURES[entry.metric]?.label ?? entry.metric} | missing in every round | – |`
              ),
            "",
          ],
    missed,
  }
}

const NAMES: Record<Target, string> = {
  kirana: "Kirana",
  "kirana-dense": "Kirana (dense names)",
  "kirana-hashed": "Kirana (hashed names)",
  "kirana-previous": "Kirana (previous release)",
  stylex: "StyleX",
  "stylex-swc": "StyleX (SWC)",
  tailwind: "Tailwind CSS",
}

/** "A, B and C". */
const list = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`

export function formatValue(value: number, unit: string): string {
  if (!Number.isFinite(value)) return "–"
  if (unit === "bytes")
    return value >= 1_000_000
      ? `${(value / 1_000_000).toFixed(2)} MB`
      : `${(value / 1000).toFixed(1)} kB`
  if (unit === "ms")
    return value >= 1000
      ? `${(value / 1000).toFixed(2)} s`
      : `${value.toFixed(1)} ms`
  return value.toFixed(0)
}

/**
 * A cell: the median, and the range when the samples vary; with how many rounds gave no sample when
 * some did not (`meta.missing`), and "missing" when none did.
 */
function cell(row: Row | undefined, missing?: Missing): string {
  const absent = missing ? ` · ${missing.rounds.length} missing` : ""
  if (!row) return missing ? "missing" : "–"
  const value = formatValue(row.median, row.unit)
  return row.min === row.max
    ? `${value}${absent}`
    : `${value} <sub>${formatValue(row.min, row.unit)}–${formatValue(row.max, row.unit)}</sub>${absent}`
}

/** `meta.missing` by cell and implementation, for `cell`. */
function missingIndex(results: Results) {
  const index = new Map<string, Missing>(
    (results.meta.missing ?? []).map((entry) => [
      `${key(entry.corpus, entry.scenario, entry.metric)}|${entry.target}`,
      entry,
    ])
  )
  return (corpus: string, scenario: string, metric: string, target: Target) =>
    index.get(`${key(corpus, scenario, metric)}|${target}`)
}

/**
 * Every row with rounds beyond the far fences (`outliers` in `src/stats.ts`), folded away: a flag
 * for a reader looking at a wide range, never a removal.
 */
function outlierSection(results: Results): string[] {
  const flagged = results.rows.filter((row) => (row.outliers ?? []).length > 0)
  if (flagged.length === 0) return []
  return [
    "## Outlier rounds",
    "",
    `${flagged.length} of ${results.rows.length} cells have a round more than three interquartile ranges beyond a quartile. They are flagged, not removed: every median, range and interval above includes them.`,
    "",
    "<details><summary>The rounds</summary>",
    "",
    ...flagged.map(
      (row) =>
        `- **${MEASURES[row.metric]?.label ?? row.metric}**, ${corpusName(row.corpus)}${row.scenario === "build" ? "" : `, ${row.scenario}`}, ${NAMES[row.target]}: ${row
          .outliers!.map(
            (index) => `${formatValue(row.samples[index]!, row.unit)}`
          )
          .join(
            ", "
          )} (median ${formatValue(row.median, row.unit)}, ${row.outliers!.length} of ${row.n}).`
    ),
    "",
    "</details>",
    "",
  ]
}

/** Every round that gave no sample, cell by cell, and why: none is ever written as a number. */
function missingSection(results: Results): string[] {
  const missing = results.meta.missing ?? []
  if (missing.length === 0) return []
  return [
    "## Missing samples",
    "",
    "Rounds that gave no sample: an interaction that failed, or a run that did not end as one does. They are left out of every median and interval above, never counted as a number.",
    "",
    ...missing.map(
      (entry) =>
        `- **${MEASURES[entry.metric]?.label ?? entry.metric}**, ${corpusName(entry.corpus)}${entry.scenario === "build" ? "" : `, ${entry.scenario}`}, ${NAMES[entry.target]}: ${entry.rounds.join("; ")}.`
    ),
    "",
  ]
}

/**
 * A ratio and its interval as text, to two places, or three when two would show one of them as
 * 1.00: a real difference of 0.4 % must not read as "1.00× higher".
 */
export function ratioParts({
  ratio,
  low,
  high,
}: Pick<Comparison, "ratio" | "low" | "high">): [string, string, string] {
  const values = [ratio, low, high]
  const places = values.some((value) => value.toFixed(2) === "1.00") ? 3 : 2
  return values.map((value) => value.toFixed(places)) as [
    string,
    string,
    string,
  ]
}

export function formatRatio(comparison: Comparison | undefined): string {
  if (!comparison) return "–"
  const { low, high, verdict } = comparison
  const [ratio, lowText, highText] = ratioParts(comparison)
  if (MEASURES[comparison.metric]?.judged === false)
    return `${ratio}× not judged`
  const shown = `${ratio}×`
  const interval = low === high ? "" : ` <sub>${lowText}–${highText}</sub>`
  const word =
    verdict === "lower"
      ? "lower"
      : verdict === "higher"
        ? "**higher**"
        : "no clear difference"
  return `${shown}${interval} ${word}`
}

/** Kirana built with its other naming (`src/targets.ts`): never another tool. */
const isNaming = (target: Target) =>
  target === "kirana-dense" || target === "kirana-hashed"

/**
 * What dense names change, as dense ÷ hashed: every size the build and the large-dom page measure,
 * on the corpus totals and each large-dom size, so the effect reads at a glance. Against
 * `kirana-hashed` (dense names the default) Kirana's ratio is already dense ÷ hashed; against
 * `kirana-dense` (dense names opt-in) it is hashed ÷ dense, and is turned round.
 */
function denseSection(results: Results): string[] {
  const versus = results.comparisons.filter(
    (comparison) =>
      isNaming(comparison.against) &&
      comparison.scenario === "build" &&
      (comparison.corpus.endsWith("/total") ||
        comparison.corpus.startsWith("large-dom") ||
        comparison.corpus.startsWith("scale-curve/")) &&
      MEASURES[comparison.metric]?.judged !== false &&
      comparison.metric !== "build"
  )
  if (versus.length === 0) return []
  const hashed = versus.some(
    (comparison) => comparison.against === "kirana-hashed"
  )
  return [
    "## Dense names",
    "",
    hashed
      ? 'Kirana as published, with dense names (the default since 0.4.0), over Kirana built with `names: "hashed"`: below 1 is smaller with dense names.'
      : 'Kirana built with `names: "dense"` over Kirana as published: below 1 is smaller with dense names.',
    "",
    "| Corpus | Measure | Dense ÷ hashed |",
    "| --- | --- | --- |",
    ...versus.map((comparison) => {
      const inverse =
        comparison.against === "kirana-hashed"
          ? comparison
          : {
              ratio: 1 / comparison.ratio,
              low: 1 / comparison.high,
              high: 1 / comparison.low,
            }
      const [ratio, low, high] = ratioParts(inverse)
      return `| ${corpusName(comparison.corpus)} | ${MEASURES[comparison.metric]?.label ?? comparison.metric} | ${ratio}×${inverse.low === inverse.high ? "" : ` <sub>${low}–${high}</sub>`} |`
    }),
    "",
  ]
}

const key = (corpus: string, scenario: string, metric: string) =>
  `${corpus}|${scenario}|${metric}`

/**
 * This release against the one before it, both built from the same sources in the same rounds:
 * build time and output on each app and on all of them, this release's median over the previous
 * one's. Two releases are compared here only, never across two sessions (fairness rule 6): a
 * session on another runner moves every tool's numbers, as much as a release would.
 */
function previousSection(results: Results): string[] {
  const { meta } = results
  const previous = meta.previous
  const title = ["## Against the previous release", ""]
  if (!previous)
    return meta.missingParts?.previous
      ? [
          ...title,
          `Not in this session: ${meta.missingParts.previous}. The other sections stand; this one compares nothing until the previous release is measured again.`,
          "",
        ]
      : []
  if (previous.skipped !== undefined)
    return [
      ...title,
      `Kirana ${previous.kirana}, the release before, was not measured: ${previous.skipped}.`,
      "",
    ]
  const metrics = Object.keys(MEASURES)
  const versus = results.comparisons
    .filter(
      (comparison) =>
        comparison.against === "kirana-previous" &&
        comparison.scenario === "build" &&
        comparison.corpus.startsWith("previous/") &&
        MEASURES[comparison.metric]?.judged !== false
    )
    .sort(
      (a, b) =>
        Number(b.corpus.endsWith("/total")) -
          Number(a.corpus.endsWith("/total")) ||
        a.corpus.localeCompare(b.corpus) ||
        metrics.indexOf(a.metric) - metrics.indexOf(b.metric)
    )
  if (versus.length === 0) return []
  const rows = new Map<string, Row>(
    results.rows.map((row) => [
      `${key(row.corpus, row.scenario, row.metric)}|${row.target}`,
      row,
    ])
  )
  const at = (comparison: Comparison, target: Target) =>
    rows.get(
      `${key(comparison.corpus, comparison.scenario, comparison.metric)}|${target}`
    )
  const label = (comparison: Comparison) =>
    MEASURES[comparison.metric]?.label ?? comparison.metric
  const higher = versus.filter((comparison) => comparison.verdict === "higher")
  return [
    ...title,
    `Kirana ${meta.kirana} over Kirana ${previous.kirana}, the release before it, installed from npm and built from the same sources in the same rounds${previous.machine?.runner ? ` on their own runner (${previous.machine.hardware.cpu}, ${previous.machine.hardware.cores} cores), beside the rest of the session: compare within this section, never with the tables above` : ""}: below 1 is lower for ${meta.kirana}.`,
    "",
    ...(higher.length === 0
      ? [`No measure is higher than in ${previous.kirana} with confidence.`]
      : [
          `Higher than in ${previous.kirana} with confidence:`,
          "",
          ...higher.map((comparison) => {
            const [ratio, low, high] = ratioParts(comparison)
            return `- **${label(comparison)}**, ${corpusName(comparison.corpus)}: ${ratio}× (${low}–${high}).`
          }),
        ]),
    "",
    `| Corpus | Measure | Kirana ${previous.kirana} | Kirana ${meta.kirana} | ${meta.kirana} ÷ ${previous.kirana} |`,
    "| --- | --- | --- | --- | --- |",
    ...versus.map(
      (comparison) =>
        `| ${corpusName(comparison.corpus)} | ${label(comparison)} | ${cell(at(comparison, "kirana-previous"))} | ${cell(at(comparison, "kirana"))} | ${formatRatio(comparison)} |`
    ),
    "",
  ]
}

function table(
  results: Results,
  corpus: string,
  scenario: string,
  shown: readonly Target[]
): string[] {
  const rows = new Map<string, Row>(
    results.rows.map((row) => [
      `${key(row.corpus, row.scenario, row.metric)}|${row.target}`,
      row,
    ])
  )
  const comparisons = new Map<string, Comparison>(
    results.comparisons.map((comparison) => [
      `${key(comparison.corpus, comparison.scenario, comparison.metric)}|${comparison.against}`,
      comparison,
    ])
  )
  const missing = missingIndex(results)
  const metrics = Object.keys(MEASURES).filter((metric) =>
    shown.some(
      (target) =>
        rows.has(`${key(corpus, scenario, metric)}|${target}`) ||
        missing(corpus, scenario, metric, target)
    )
  )
  if (metrics.length === 0) return []
  // The other naming's ratio is dense ÷ hashed, so it is in its own section.
  const others = shown.filter(
    (target) => target !== "kirana" && !isNaming(target)
  )
  return [
    `| Measure | ${shown.map((target) => NAMES[target]).join(" | ")} | ${others.map((target) => `Kirana ÷ ${NAMES[target]}`).join(" | ")} |`,
    `| --- |${" --- |".repeat(shown.length + others.length)}`,
    ...metrics.map((metric) => {
      const at = (target: Target) =>
        rows.get(`${key(corpus, scenario, metric)}|${target}`)
      const versus = (against: string) =>
        comparisons.get(`${key(corpus, scenario, metric)}|${against}`)
      return `| ${MEASURES[metric]!.label} | ${shown.map((target) => cell(at(target), missing(corpus, scenario, metric, target))).join(" | ")} | ${others.map((target) => formatRatio(versus(target))).join(" | ")} |`
    }),
    "",
  ]
}

const corpusName = (corpus: string) => {
  if (corpus.endsWith("/total")) return "All apps"
  const [name, part] = corpus.split("/")
  if (name === "scale-curve")
    return `\`scale-curve\`, ${Number(part).toLocaleString("en-US")} components`
  if (name === "large-dom")
    return part
      ? `\`large-dom\`, ${Number(part).toLocaleString("en-US")} rows`
      : "`apps/large-dom`"
  return `\`apps/${part}\``
}

/** The curve: each measure's median at every size, per implementation, and Kirana's ratio beneath. */
function curve(
  results: Results,
  sizes: number[],
  shown: readonly Target[]
): string[] {
  const median = (size: number, metric: string, target: Target) =>
    results.rows.find(
      (row) =>
        row.corpus === `scale-curve/${size}` &&
        row.metric === metric &&
        row.target === target
    )?.median
  const ratio = (size: number, metric: string, against: Target) =>
    results.comparisons.find(
      (entry) =>
        entry.corpus === `scale-curve/${size}` &&
        entry.metric === metric &&
        entry.against === against
    )
  const head = sizes.map((size) => size.toLocaleString("en-US"))
  return (["build", "totalGzip"] as const).flatMap((metric) => {
    const unit = metric === "build" ? "ms" : "bytes"
    return [
      `**${MEASURES[metric]!.label}**`,
      "",
      `| | ${head.join(" | ")} |`,
      `| --- | ${head.map(() => "---").join(" | ")} |`,
      ...shown.map(
        (target) =>
          `| ${NAMES[target]} | ${sizes.map((size) => formatValue(median(size, metric, target) ?? Number.NaN, unit)).join(" | ")} |`
      ),
      ...shown
        .filter((target) => target !== "kirana")
        .map(
          (against) =>
            `| Kirana ÷ ${NAMES[against]} | ${sizes.map((size) => formatRatio(ratio(size, metric, against))).join(" | ")} |`
        ),
      "",
    ]
  })
}

/** A machine in one line: "ubuntu26 20261129: AMD EPYC 7763, 4 cores, 16 GB". */
const machineLine = ({ runner, hardware }: Machine) =>
  `${runner ? `${runner}: ` : ""}${hardware.cpu}, ${hardware.cores} cores, ${hardware.ramGb} GB`

export function renderReport(results: Results): string {
  const { meta } = results
  // A part's machine is named when a runner of its own measured it; on one machine, nothing differs.
  const machines = Object.fromEntries(
    Object.entries(meta.machines ?? {}).filter(([, machine]) => machine.runner)
  ) as NonNullable<typeof meta.machines>
  const failed = Object.entries(meta.conformance).filter(
    ([, state]) => state !== "passed"
  )
  // A loss on the corpus total is listed once; an app's own loss only when the total has none.
  // Against its own build with the other naming, Kirana "higher" is the naming's effect: not a
  // loss. Its previous release is no other tool: what changed since is in its own section.
  const judged = results.comparisons.filter(
    (comparison) =>
      comparison.verdict === "higher" &&
      !isNaming(comparison.against) &&
      comparison.against !== "kirana-previous" &&
      MEASURES[comparison.metric]?.judged !== false
  )
  const totalBehind = new Set(
    judged
      .filter((comparison) => comparison.corpus.endsWith("/total"))
      .map((comparison) => `${comparison.metric}|${comparison.against}`)
  )
  const behind = judged.filter(
    (comparison) =>
      comparison.corpus.endsWith("/total") ||
      !totalBehind.has(`${comparison.metric}|${comparison.against}`)
  )
  const curveSizes = [
    ...new Set(
      results.rows
        .map((row) => /^scale-curve\/(\d+)$/.exec(row.corpus)?.[1])
        .filter((size): size is string => size !== undefined)
        .map(Number)
    ),
  ].sort((a, b) => a - b)
  const corpora = [
    ...new Set(
      results.rows
        .filter(
          (row) =>
            (row.tier === "A" || row.tier === "B") &&
            !row.corpus.startsWith("scale-curve/") &&
            !row.corpus.startsWith("previous/")
        )
        .map((row) => row.corpus)
    ),
  ].sort((a, b) =>
    a.endsWith("/total") ? -1 : b.endsWith("/total") ? 1 : a.localeCompare(b)
  )
  const runtime = [
    ...new Set(
      results.rows
        .filter((row) => row.tier === "C")
        .map((row) => `${row.corpus}|${row.scenario}`)
    ),
  ]
  // The implementations this run measured, in their usual order. The previous release has its own
  // section, so the tables compare the tools.
  // A target whose every round of a cell went missing was still measured: its cells say missing.
  const measured = new Set([
    ...results.rows.map((row) => row.target),
    ...(meta.missing ?? []).map((entry) => entry.target),
  ])
  const shown = TARGETS.filter(
    (target) => measured.has(target) && target !== "kirana-previous"
  )
  const against = list(
    OTHERS.filter(
      (target) =>
        measured.has(target) &&
        !isNaming(target) &&
        target !== "kirana-previous"
    ).map((target) => NAMES[target])
  )
  const targets = Object.entries(meta.targets)
    .map(([name, version]) => `\`${name}\` ${version}`)
    .join(", ")

  const editor = editorTable(results)
  const partial = meta.partial
  const why = meta.conformanceFailures ?? {}
  const lines = [
    `# Kirana ${meta.kirana}, measured against ${against}`,
    "",
    ...(partial
      ? [
          "> [!WARNING]",
          `> **A partial session.** ${partial.failed ? `It stopped in ${partial.failed.phase}` : "It was stopped, or was still running, before its last phase"}: of ${partial.planned.join(", ")}, ${partial.completed.length === 0 ? "none was finished" : `only ${partial.completed.join(", ")} ${partial.completed.length === 1 ? "was" : "were"} finished`}. ` +
            'The numbers below are what it measured before that, kept so nothing is lost; a partial file is never published as a session (METHODOLOGY.md, "A session that stops").',
          ...(partial.failed
            ? [
                ">",
                "> ```text",
                ...partial.failed.error.split("\n").map((line) => `> ${line}`),
                "> ```",
              ]
            : []),
          "",
        ]
      : []),
    ...(failed.length > 0
      ? [
          `> [!CAUTION]`,
          `> Conformance has not passed for ${failed.map(([app, state]) => `\`${app}\` (${state}${why[app] ? `: ${why[app]}` : ""})`).join(", ")}. ` +
            "Those builds are not shown to render the same, so their numbers below are for tracking only and must not be quoted (METHODOLOGY.md, rule 8)." +
            (meta.missingParts?.conformance
              ? ` Conformance is not in this session: ${meta.missingParts.conformance}.`
              : "") +
            (meta.missingParts?.curveConformance
              ? ` The scale curve's conformance is not in this session: ${meta.missingParts.curveConformance}.`
              : ""),
          "",
        ]
      : []),
    "| | |",
    "| --- | --- |",
    `| Date | ${meta.date.slice(0, 10)} |`,
    `| Kirana | ${meta.kirana}, from npm |`,
    `| Versions | ${targets} |`,
    `| Machine | ${meta.runner ? `${meta.runner}: ` : ""}${meta.hardware.cpu}, ${meta.hardware.cores} cores, ${meta.hardware.ramGb} GB, ${meta.hardware.os} |`,
    ...(machines.runtime
      ? [`| Browser | its own runner, ${machineLine(machines.runtime)} |`]
      : []),
    ...(machines.largeDom
      ? [`| large-dom | its own runner, ${machineLine(machines.largeDom)} |`]
      : []),
    `| Tools | Node.js ${meta.runtime.node}, Bun ${meta.runtime.bun}${meta.runtime.chrome ? `, Chrome ${meta.runtime.chrome}` : ""} |`,
    `| Rounds | ${meta.rounds.build} cold builds per app after ${meta.rounds.warmup} warm-up; ${meta.rounds.runtime} runtime runs${meta.rounds.largeDom ? `; ${meta.rounds.largeDom} rounds at each large-dom size` : ""}${meta.rounds.scaleCurve ? `; ${meta.rounds.scaleCurve} cold builds at each scale-curve size` : ""}${meta.rounds.editor ? `; ${meta.rounds.editor} editing sessions` : ""} |`,
    `| Corpus | commit \`${meta.corpusCommit.slice(0, 7)}\` |`,
    `| Conformance | ${Object.entries(meta.conformance)
      .map(([app, state]) => `\`${app}\` ${state}`)
      .join(" · ")} |`,
    ...(meta.run ? [`| Run | ${meta.run} |`] : []),
    "",
    "Each cell is the median of every round, with the lowest and highest beneath it when they differ. " +
      "**Kirana ÷ StyleX** is Kirana's median over StyleX's: below 1 is lower for Kirana. " +
      "The small range beside it is the 95 % confidence interval, and a difference is called one only when that interval excludes 1. " +
      "Lower is better for every measure.",
    "",
    "## Where Kirana is behind",
    "",
    ...editor.missed,
    ...(editor.missed.length > 0 ? [""] : []),
    ...(behind.length === 0
      ? [
          editor.missed.length > 0
            ? "Against the other tools, no measure has Kirana higher with confidence."
            : "In this run, no measure has Kirana higher with confidence.",
          "",
        ]
      : [
          ...behind.map((comparison) => {
            const [ratio, low, high] = ratioParts(comparison)
            return (
              `- **${MEASURES[comparison.metric]?.label ?? comparison.metric}**, ${corpusName(comparison.corpus)}${comparison.scenario === "build" ? "" : `, ${comparison.scenario}`}: ` +
              `${ratio}× ${NAMES[comparison.against]} (${low}–${high}).`
            )
          }),
          "",
        ]),
    ...denseSection(results),
    ...previousSection(results),
    "## Build and output",
    "",
    ...corpora.flatMap((corpus) => [
      `### ${corpusName(corpus)}`,
      "",
      ...table(results, corpus, "build", shown),
    ]),
    ...(runtime.length > 0 || meta.missingParts?.largeDom
      ? [
          "## In the browser",
          "",
          ...(machines.runtime || machines.largeDom
            ? [
                "These ran on runners of their own, named above the tables: each compared every implementation within its own rounds on its one machine, so compare within a table, never across them.",
                "",
              ]
            : []),
          ...(meta.missingParts?.largeDom
            ? [
                `The large-dom table is not in this session: ${meta.missingParts.largeDom}.`,
                "",
              ]
            : []),
        ]
      : []),
    ...runtime.flatMap((entry) => {
      const [corpus, scenario] = entry.split("|") as [string, string]
      return [
        `### ${corpusName(corpus)}, ${scenario}`,
        "",
        ...table(results, corpus, scenario, shown),
      ]
    }),
    ...(curveSizes.length > 0
      ? [
          "## Scale curve",
          "",
          `The same generated components at ${list(curveSizes.map((size) => size.toLocaleString("en-US")))} components, each size built cold${meta.scaleCurve?.runner ? ` on its own runner (${meta.scaleCurve.hardware.cpu}, ${meta.scaleCurve.hardware.cores} cores), beside the rest of the session: compare within this section, never with the tables above` : ""}.`,
          "",
          ...curve(results, curveSizes, shown),
          ...curveSizes.flatMap((size) => [
            `### ${corpusName(`scale-curve/${size}`)}`,
            "",
            ...table(results, `scale-curve/${size}`, "build", shown),
          ]),
        ]
      : meta.missingParts?.scaleCurve
        ? [
            "## Scale curve",
            "",
            `Not in this session: ${meta.missingParts.scaleCurve}. It was published without it on purpose; the other sections stand.`,
            "",
          ]
        : []),
    ...editor.lines,
    ...missingSection(results),
    ...outlierSection(results),
    "## Method",
    "",
    `- **Builds** are each app's own \`vite build\`, cold (its \`dist\` and Vite cache removed first), interleaved so a round builds ${list(shown.map((target) => NAMES[target]))} in turn.`,
    ...(measured.has("kirana-dense")
      ? [
          '- **Kirana (dense names)** is the Kirana corpus built with `names: "dense"`: the same apps and sources, into its own folder, with conformance comparing it to the hashed build. Its ratios are in **Dense names**, as dense ÷ hashed.',
        ]
      : []),
    ...(measured.has("kirana-hashed")
      ? [
          '- **Kirana (hashed names)** is the Kirana corpus built with `names: "hashed"`: the same apps and sources, into its own folder, with conformance comparing it to Kirana as published, whose production builds write dense names by default since 0.4.0. Its ratios are in **Dense names**, as dense ÷ hashed.',
        ]
      : []),
    ...(measured.has("kirana-previous") && meta.previous
      ? [
          `- **Kirana (previous release)** is the Kirana corpus copied with Kirana ${meta.previous.kirana} from npm in its place (\`scripts/sync-previous.ts\`): the same sources, and every other dependency at the version the corpus resolves. It and Kirana build the three apps, interleaved, without conformance, and its ratios are in **Against the previous release**, as ${meta.kirana} ÷ ${meta.previous.kirana}.`,
        ]
      : []),
    ...(measured.has("stylex-swc")
      ? [
          "- **StyleX (SWC)** builds the StyleX sources with `@stylexswc/unplugin`, the Rust compiler, in place of the Babel plugin; conformance compares it with the Babel build.",
        ]
      : []),
    ...(results.rows.some((row) => row.metric === "buildMemory")
      ? [
          "- **Build, peak memory and CPU time** are the build's process tree as the system accounts it when it ends: the largest resident set of any one of its processes, and the user and system time of all of them. They are shown without a verdict.",
        ]
      : []),
    "- **Sizes** are every client asset of the type, each compressed on its own as a browser receives it: gzip at level 9, brotli at quality 11.",
    "- **In the browser**, the page is grown to the same number of elements in each build, the CPU is throttled, and the renderer's own counters are read through the DevTools protocol.",
    ...(meta.rounds.editor
      ? [
          "- **In the editor**, each session starts the published `kirana-style lsp` on the three apps, opens every UI component and page, hovers style positions in a seeded order and edits a value and back, timing each answer and the diagnostics after each edit; memory is the server's resident set. `kirana-style check` runs cold over the web app and the UI package.",
        ]
      : []),
    ...(meta.rounds.scaleCurve
      ? [
          "- **scale-curve** writes the same components for every implementation from one seeded sequence (`scripts/scale-curve.ts`): tokens, a font size with its line height and a recipe in each, a hover state in half, a breakpoint in three in ten, a relation in one in four and a runtime value in three in twenty, each implementation in its own idiom. Conformance compares every size's page, every component on it.",
        ]
      : []),
    ...(meta.rounds.largeDom
      ? [
          "- **large-dom** is an order table built at each size from each implementation's own components, with the same seeded rows. Each round filters it to Overdue and back to All (each timed from the click to the next frame), scrolls through it, and moves the pointer across rows; the heap is read after a garbage collection. Its HTML and `class` bytes are the page as the server sent it.",
        ]
      : []),
    meta.runner
      ? "- **The machine** is a shared CI runner, and GitHub may give another run a different processor (this run's is under Machine above), so absolute times move from run to run; compare the ratios within this run, never numbers from two runs."
      : "- **The machine** is a developer's, not a CI runner: these numbers are for checking the lab, not for quoting.",
    "- **Style rules and declarations** are shown without a verdict: an atomic stylesheet always has more, smaller rules, and what that costs is measured by the sizes and the browser times.",
    "- The rules a quoted number has to meet are in METHODOLOGY.md, and every raw sample is in `results.json` beside this file.",
    "",
  ]
  return lines.join("\n")
}
