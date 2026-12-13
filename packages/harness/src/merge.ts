/**
 * Joins a CI session's parts into one `results.json` and `report.md`: the measuring session
 * (`run.ts --no-scale-curve --no-conformance`) and the jobs that ran on runners of their own, the
 * scale curve (`--only-scale-curve`), the previous release (`--only-previous`) and conformance
 * (`--only-conformance`), each named in its file (`meta.part`).
 *
 *   bun src/merge.ts <session>/results.json <part>/results.json … --out <folder>
 *                    [--missing previous=<why>] [--missing conformance=<why>]
 *
 * Every comparison stays within its part: each compared its implementations on one machine, and a
 * part's machine is recorded beside the session's (`meta.scaleCurve`, `meta.previous.machine`), so
 * no number from one machine is ever set against one from another. Conformance measures nothing:
 * its outcome per app replaces the session's "not run".
 *
 * A partial file (`meta.partial`: its run stopped before its last phase) is never joined as a whole
 * part. As the session or the scale curve it is refused, since nothing can be published without
 * them; as the previous release or conformance it is left out, like a part that did not run, and
 * the report says why (`meta.missingParts`). `--missing` names a part the workflow could not hand
 * over at all, with why, so the report says that too instead of dropping its section silently.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

import { renderReport } from "./report.ts"
import type { Meta, PartialSession, Results } from "./results.ts"

/** The corpora a part measured on its own runner, by the part that measures them. */
const PARTS = { scaleCurve: "scale-curve/", previous: "previous/" } as const
type Part = NonNullable<Meta["part"]>

/** Which part a file is, as `run.ts` wrote it. */
function partOf(results: Results): Part {
  if (results.meta.part) return results.meta.part
  throw new Error(
    "a part must be the scale curve, the previous release or conformance (run.ts --only-…)"
  )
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

/** The parts a session is published without, its report saying why (`meta.missingParts`). */
const OPTIONAL = ["previous", "conformance"] as const
type Optional = (typeof OPTIONAL)[number]

export type MergeOptions = {
  /** Parts the workflow could not hand over, with why: their sections say so. */
  missing?: NonNullable<Meta["missingParts"]>
}

/**
 * A part's conformance outcomes over the ones so far, for the keys `taken` accepts, with why each
 * failed run gave no verdict: an outcome replaced takes its reason, or its lack of one, with it.
 */
function conformanceFrom(
  meta: Meta,
  part: Meta,
  taken: (key: string) => boolean
): Pick<Meta, "conformance" | "conformanceFailures"> {
  const outcomes = Object.fromEntries(
    Object.entries(part.conformance).filter(([key]) => taken(key))
  )
  const failures = Object.fromEntries([
    ...Object.entries(meta.conformanceFailures ?? {}).filter(
      ([key]) => !(key in outcomes)
    ),
    ...Object.entries(part.conformanceFailures ?? {}).filter(([key]) =>
      taken(key)
    ),
  ])
  return {
    conformance: { ...meta.conformance, ...outcomes },
    // Undefined, not left out, so the spread meta's reasons do not survive their outcomes.
    conformanceFailures:
      Object.keys(failures).length > 0 ? failures : undefined,
  }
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
  const owned = (corpus: string) =>
    Object.values(PARTS).some((prefix) => corpus.startsWith(prefix))
  const missingParts: NonNullable<Meta["missingParts"]> = {
    ...options.missing,
  }
  let merged: Results = {
    meta: session.meta,
    rows: session.rows.filter((row) => !owned(row.corpus)),
    comparisons: session.comparisons.filter((entry) => !owned(entry.corpus)),
  }
  for (const part of parts) {
    if (part.meta.kirana !== session.meta.kirana)
      throw new Error(
        `the parts measured different releases: ${session.meta.kirana} and ${part.meta.kirana}`
      )
    const kind = partOf(part)
    if (part.meta.partial) {
      const note = partialNote(part.meta.partial)
      if (kind === "scaleCurve")
        throw new Error(
          `the scale curve is partial, ${note}: measure it again (bench.yml with parts: scale-curve) before publishing`
        )
      missingParts[kind] = `its part is partial, ${note}`
      continue
    }
    if (kind !== "scaleCurve") delete missingParts[kind]
    const ours = (corpus: string) =>
      kind !== "conformance" && corpus.startsWith(PARTS[kind])
    const meta: Meta =
      kind === "conformance"
        ? {
            ...merged.meta,
            ...conformanceFrom(merged.meta, part.meta, () => true),
          }
        : kind === "scaleCurve"
          ? {
              ...merged.meta,
              rounds: {
                ...merged.meta.rounds,
                scaleCurve: part.meta.rounds.scaleCurve!,
              },
              // The curve's conformance, one entry per size (`scale-curve/<size>`).
              ...conformanceFrom(merged.meta, part.meta, (corpus) =>
                corpus.startsWith("scale-curve")
              ),
              scaleCurve: machineOf(part.meta),
            }
          : {
              ...merged.meta,
              previous: {
                ...part.meta.previous!,
                machine: machineOf(part.meta),
              },
            }
    merged = {
      meta,
      rows: [...merged.rows, ...part.rows.filter((row) => ours(row.corpus))],
      comparisons: [
        ...merged.comparisons,
        ...part.comparisons.filter((entry) => ours(entry.corpus)),
      ],
    }
  }
  const absent = OPTIONAL.filter((kind) => missingParts[kind] !== undefined)
  return absent.length > 0
    ? {
        ...merged,
        meta: {
          ...merged.meta,
          missingParts: Object.fromEntries(
            absent.map((kind) => [kind, missingParts[kind]!])
          ),
        },
      }
    : merged
}

/** `--missing previous=<why>`, as many as given, into `MergeOptions.missing`. */
export function missingOptions(
  args: readonly string[]
): MergeOptions["missing"] {
  const missing: NonNullable<Meta["missingParts"]> = {}
  args.forEach((arg, index) => {
    if (arg !== "--missing") return
    const value = args[index + 1] ?? ""
    const split = value.indexOf("=")
    const kind = value.slice(0, split) as Optional
    if (split < 0 || !OPTIONAL.includes(kind))
      throw new Error(
        `--missing wants previous=<why> or conformance=<why>, got ${JSON.stringify(value)}`
      )
    missing[kind] = value.slice(split + 1)
  })
  return missing
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const at = args.indexOf("--out")
  const out = at < 0 ? undefined : args[at + 1]
  const [sessionFile, ...partFiles] = args.filter(
    (arg, index) =>
      !arg.startsWith("--") &&
      args[index - 1] !== "--out" &&
      args[index - 1] !== "--missing"
  )
  if (!sessionFile || partFiles.length === 0 || !out) {
    console.error(
      "usage: bun src/merge.ts <session>/results.json <part>/results.json … --out <folder>"
    )
    process.exit(2)
  }
  const read = (file: string) =>
    JSON.parse(readFileSync(file, "utf8")) as Results
  let results: Results
  try {
    results = mergeParts(read(sessionFile), partFiles.map(read), {
      missing: missingOptions(args),
    })
  } catch (error) {
    console.error(
      `${process.env.GITHUB_ACTIONS ? "::error::" : ""}${(error as Error).message}`
    )
    process.exit(1)
  }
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
