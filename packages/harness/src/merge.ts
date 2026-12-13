/**
 * Joins a CI session's parts into one `results.json` and `report.md`: the session (`bench`, the
 * builds and the editor) and the parts that ran on runners of their own (`src/parts.ts`): the
 * browser (`--only-runtime`), the large-dom table (`--only-large-dom`), the scale curve
 * (`--only-scale-curve`) and its conformance (`--only-curve-conformance`), the previous release
 * (`--only-previous`) and conformance (`--only-conformance`), each named in its file
 * (`meta.part`). `src/join.ts` picks the files in CI.
 *
 *   bun src/merge.ts <session>/results.json <part>/results.json … --out <folder>
 *                    [--missing <part>=<why>] … [--without large-dom] [--without scale-curve]
 *
 * Every comparison stays within its part: each compared its implementations on one machine, and a
 * part's machine is recorded beside the session's (`meta.machines`, `meta.scaleCurve`,
 * `meta.previous.machine`), so no number from one machine is ever set against one from another.
 * A part's corpora are taken from it in place of the session's, so a session from before the parts
 * were split, which measured them all, still joins. Conformance measures nothing: its outcome per
 * app replaces the session's "not run", and a "not run" never replaces an outcome.
 *
 * The site reads the browser, the large-dom table and the scale curve (`REQUIRED`): a session
 * without one of them, or with a partial one (`meta.partial`: its run stopped before its last
 * phase), is refused, unless the maintainer named the large-dom table or the scale curve to publish
 * without (`--without`), and then the report says it is missing and why (`meta.missingParts`). A
 * partial or absent previous release, conformance or curve conformance is left out the same way.
 * `--missing` says why the workflow could not hand a part over.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

import {
  MAY_GO_WITHOUT,
  PARTS,
  PART_NAMES,
  REQUIRED,
  nameOf,
  partList,
} from "./parts.ts"
import type { Kind, PartName } from "./parts.ts"
import { renderReport } from "./report.ts"
import type { Meta, PartialSession, Results, Tier } from "./results.ts"

type Entry = { tier: Tier; corpus: string }

/** The parts that join the session, as the workflow names them. */
const JOINING = PART_NAMES.filter((name) => PARTS[name] !== undefined).join(
  ", "
)

/** What each part measured: its rows, comparisons and missing samples, by tier and corpus. */
const OWNS: Record<Kind, (entry: Entry) => boolean> = {
  runtime: ({ tier, corpus }) =>
    tier === "C" && corpus.startsWith("three-way/"),
  largeDom: ({ corpus }) =>
    corpus === "large-dom" || corpus.startsWith("large-dom/"),
  scaleCurve: ({ corpus }) => corpus.startsWith("scale-curve/"),
  previous: ({ corpus }) => corpus.startsWith("previous/"),
  curveConformance: () => false,
  conformance: () => false,
}

/**
 * The order parts are joined in, whatever order they are given: the conformance parts last, so
 * their outcomes stand over a measuring part's "not run".
 */
const ORDER: readonly Kind[] = [
  "runtime",
  "largeDom",
  "scaleCurve",
  "previous",
  "curveConformance",
  "conformance",
]

const LABEL: Record<Kind, string> = {
  runtime: "the browser",
  largeDom: "the large-dom table",
  scaleCurve: "the scale curve",
  curveConformance: "the scale curve's conformance",
  previous: "the previous release",
  conformance: "conformance",
}

/** The conformance outcomes each part may set, by key. */
const CHECKS: Partial<Record<Kind, (key: string) => boolean>> = {
  conformance: () => true,
  curveConformance: (key) => key.startsWith("scale-curve/"),
  scaleCurve: (key) => key.startsWith("scale-curve/"),
}

/** Which part a file is, as `run.ts` wrote it. */
function partOf(results: Results): Kind {
  if (results.meta.part) return results.meta.part
  throw new Error(`a part must be one of ${JOINING} (run.ts --only-…)`)
}

const machineOf = (meta: Meta) => ({
  hardware: meta.hardware,
  ...(meta.runner ? { runner: meta.runner } : {}),
  ...(meta.run ? { run: meta.run } : {}),
})

/** What a partial file holds and why it stopped, in words. */
export function partialNote({ completed, failed }: PartialSession): string {
  const done =
    completed.length === 0
      ? "no phase finished"
      : `it finished ${completed.join(", ")}`
  return failed
    ? `its run stopped in ${failed.phase} (${failed.error.split("\n")[0]}); ${done}`
    : `its run was stopped before it ended; ${done}`
}

type MissingParts = NonNullable<Meta["missingParts"]>

export type MergeOptions = {
  /** Parts the workflow could not hand over, with why: their sections say so. */
  missing?: Partial<Record<Kind, string>>
  /**
   * Parts the site reads that the maintainer chose to publish without (`publish-without`): the
   * large-dom table or the scale curve. Missing, each is named with why instead of refused.
   */
  without?: readonly Kind[]
}

const verdict = (state: string | undefined) =>
  state === "passed" || state === "failed"

/**
 * A part's conformance outcomes over the ones so far, for the keys `taken` accepts, with why each
 * failed run gave no verdict: an outcome replaced takes its reason, or its lack of one, with it. A
 * "not run" never replaces an outcome.
 */
function conformanceFrom(
  meta: Meta,
  part: Meta,
  taken: (key: string) => boolean
): Pick<Meta, "conformance" | "conformanceFailures"> {
  const outcomes = Object.fromEntries(
    Object.entries(part.conformance).filter(
      ([key, state]) =>
        taken(key) && (verdict(state) || !verdict(meta.conformance[key]))
    )
  )
  const failures = Object.fromEntries([
    ...Object.entries(meta.conformanceFailures ?? {}).filter(
      ([key]) => !(key in outcomes)
    ),
    ...Object.entries(part.conformanceFailures ?? {}).filter(
      ([key]) => key in outcomes
    ),
  ])
  return {
    conformance: { ...meta.conformance, ...outcomes },
    // Undefined, not left out, so the spread meta's reasons do not survive their outcomes.
    conformanceFailures:
      Object.keys(failures).length > 0 ? failures : undefined,
  }
}

/** The part's own meta over the joined one: its machine, rounds and Chrome. */
function metaFrom(merged: Meta, part: Meta, kind: Kind): Meta {
  const checks = CHECKS[kind]
  const meta = checks
    ? { ...merged, ...conformanceFrom(merged, part, checks) }
    : merged
  const chrome = part.runtime.chrome
  switch (kind) {
    case "runtime":
      return {
        ...meta,
        runtime: { ...meta.runtime, ...(chrome ? { chrome } : {}) },
        rounds: { ...meta.rounds, runtime: part.rounds.runtime },
        machines: {
          ...meta.machines,
          runtime: { ...machineOf(part), ...(chrome ? { chrome } : {}) },
        },
      }
    case "largeDom":
      return {
        ...meta,
        // The browser part's Chrome is the one the report names; this one is beside its machine.
        runtime: { ...meta.runtime, chrome: meta.runtime.chrome ?? chrome },
        rounds: { ...meta.rounds, largeDom: part.rounds.largeDom },
        machines: {
          ...meta.machines,
          largeDom: { ...machineOf(part), ...(chrome ? { chrome } : {}) },
        },
      }
    case "scaleCurve":
      return {
        ...meta,
        rounds: { ...meta.rounds, scaleCurve: part.rounds.scaleCurve! },
        scaleCurve: machineOf(part),
      }
    case "previous":
      return {
        ...meta,
        previous: { ...part.previous!, machine: machineOf(part) },
      }
    case "curveConformance":
    case "conformance":
      return meta
  }
}

/** Whether the joined file holds what a part measures: from the part, or from the session. */
function holds(results: Results, kind: Kind): boolean {
  // Conformance is there when every app it covers has an outcome: a session from before the split
  // checked them itself.
  if (kind === "curveConformance" || kind === "conformance") {
    const curve = kind === "curveConformance"
    const checked = Object.entries(results.meta.conformance).filter(
      ([key]) => key.startsWith("scale-curve/") === curve
    )
    return checked.length > 0 && checked.every(([, state]) => verdict(state))
  }
  if (kind === "previous" && results.meta.previous) return true
  return results.rows.some(OWNS[kind])
}

export function merge(session: Results, ...parts: Results[]): Results {
  return mergeParts(session, parts)
}

export function mergeParts(
  session: Results,
  parts: readonly Results[],
  options: MergeOptions = {}
): Results {
  if (session.meta.partial)
    throw new Error(
      `the session is partial, ${partialNote(session.meta.partial)}: measure it again (bench.yml with parts: bench) before publishing`
    )
  const without = options.without ?? []
  for (const kind of without)
    if (!MAY_GO_WITHOUT.includes(nameOf(kind)))
      throw new Error(
        `a session is never published without ${LABEL[kind]}: only ${MAY_GO_WITHOUT.join(" or ")}`
      )
  const required = (kind: Kind) =>
    REQUIRED.includes(kind) && !without.includes(kind)
  const again = (kind: Kind) =>
    `measure it again (bench.yml with parts: ${nameOf(kind)}, from-run naming this run) before publishing${
      MAY_GO_WITHOUT.includes(nameOf(kind))
        ? `, or publish without it (publish-without: ${nameOf(kind)})`
        : ""
    }`
  const missingParts: Partial<Record<Kind, string>> = { ...options.missing }
  const given = new Set<Kind>()
  let merged: Results = session
  const ordered = [...parts].sort(
    (a, b) => ORDER.indexOf(partOf(a)) - ORDER.indexOf(partOf(b))
  )
  for (const part of ordered) {
    if (part.meta.kirana !== session.meta.kirana)
      throw new Error(
        `the parts measured different releases: ${session.meta.kirana} and ${part.meta.kirana}`
      )
    const kind = partOf(part)
    if (part.meta.partial) {
      const note = partialNote(part.meta.partial)
      if (required(kind))
        throw new Error(`${LABEL[kind]} is partial, ${note}: ${again(kind)}`)
      missingParts[kind] = `its part is partial, ${note}`
      continue
    }
    given.add(kind)
    const owned = OWNS[kind]
    const others = <T extends Entry>(entries: readonly T[]) =>
      entries.filter((entry) => !owned(entry))
    const missing = [
      ...others(merged.meta.missing ?? []),
      ...(part.meta.missing ?? []).filter(owned),
    ]
    const meta = metaFrom(merged.meta, part.meta, kind)
    merged = {
      meta: {
        ...meta,
        missing: missing.length > 0 ? missing : undefined,
      },
      rows: [...others(merged.rows), ...part.rows.filter(owned)],
      comparisons: [
        ...others(merged.comparisons),
        ...part.comparisons.filter(owned),
      ],
    }
  }
  const absent: MissingParts = {}
  for (const kind of ORDER) {
    if (given.has(kind) || holds(merged, kind)) continue
    const why = missingParts[kind]
    if (required(kind))
      throw new Error(
        `${LABEL[kind]} is not in this session${why ? ` (${why})` : ""}: ${again(kind)}`
      )
    if (why !== undefined || REQUIRED.includes(kind))
      absent[kind as keyof MissingParts] = why ?? "it was not measured"
  }
  // What the session said was missing is said again here, from what the join found.
  const {
    missing: _missing,
    missingParts: _missingParts,
    ...meta
  } = merged.meta
  return {
    ...merged,
    meta: {
      ...meta,
      ...(merged.meta.missing ? { missing: merged.meta.missing } : {}),
      ...(Object.keys(absent).length > 0 ? { missingParts: absent } : {}),
    },
  }
}

/** The kind of a part named in the workflow, other than the session itself. */
function kindOf(name: string): Kind {
  const kind = PARTS[name as PartName]
  if (!kind)
    throw new Error(`not a part: ${JSON.stringify(name)}; one of ${JOINING}`)
  return kind
}

/** `--missing <part>=<why>`, as many as given, into `MergeOptions.missing`. */
export function missingOptions(
  args: readonly string[]
): MergeOptions["missing"] {
  const missing: Partial<Record<Kind, string>> = {}
  args.forEach((arg, index) => {
    if (arg !== "--missing") return
    const value = args[index + 1] ?? ""
    const split = value.indexOf("=")
    if (split < 0)
      throw new Error(
        `--missing wants <part>=<why>, got ${JSON.stringify(value)}`
      )
    missing[kindOf(value.slice(0, split))] = value.slice(split + 1)
  })
  return missing
}

/** `--without <part>`, as many as given, each one the site can go without. */
export function withoutOptions(args: readonly string[]): Kind[] {
  const named = args
    .filter((_, index) => args[index - 1] === "--without")
    .join(",")
  return partList(named, MAY_GO_WITHOUT, "--without").map(kindOf)
}

/** `results.json` and `report.md` in `out`, and the report in the job's summary. */
export function writeResults(results: Results, out: string) {
  const report = renderReport(results)
  mkdirSync(out, { recursive: true })
  writeFileSync(
    path.join(out, "results.json"),
    `${JSON.stringify(results, null, 2)}\n`
  )
  writeFileSync(path.join(out, "report.md"), report)
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
  console.error(`written: ${out}/results.json and report.md`)
}

export const readResults = (file: string) =>
  JSON.parse(readFileSync(file, "utf8")) as Results

/** An error as the workflow shows it, and the exit status that fails the step. */
export function fail(error: unknown): never {
  console.error(
    `${process.env.GITHUB_ACTIONS ? "::error::" : ""}${(error as Error).message}`
  )
  process.exit(1)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const at = args.indexOf("--out")
  const out = at < 0 ? undefined : args[at + 1]
  const [sessionFile, ...partFiles] = args.filter(
    (arg, index) =>
      !arg.startsWith("--") &&
      !["--out", "--missing", "--without"].includes(args[index - 1] ?? "")
  )
  if (!sessionFile || partFiles.length === 0 || !out) {
    console.error(
      "usage: bun src/merge.ts <session>/results.json <part>/results.json … --out <folder>"
    )
    process.exit(2)
  }
  try {
    writeResults(
      mergeParts(readResults(sessionFile), partFiles.map(readResults), {
        missing: missingOptions(args),
        without: withoutOptions(args),
      }),
      out
    )
  } catch (error) {
    fail(error)
  }
}
