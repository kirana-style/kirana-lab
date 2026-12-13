/**
 * `bench.yml`'s `publish`: finds each part's file among the run's artifacts, or for a part this run
 * did not measure among those of the run named by `from-run`, says why any part is not there, and
 * joins them (`src/merge.ts`).
 *
 *   bun src/join.ts --needs '<toJSON(needs)>' --run-number <n> --here <folder>
 *                   [--earlier <folder> --from-run <id>] [--without large-dom,scale-curve]
 *                   --out <folder>
 *
 * `--here` holds this run's artifacts, each in a folder named for it (`runtime-<n>`), and
 * `--earlier` the earlier run's, whatever its number. A part's job that failed still uploaded
 * what it measured, in a file marked partial: it is handed to the merge, which refuses it or leaves
 * it out with its reason, never takes it as whole.
 */
import { existsSync, readdirSync } from "node:fs"
import path from "node:path"

import {
  fail,
  mergeParts,
  readResults,
  withoutOptions,
  writeResults,
} from "./merge.ts"
import { PARTS, PART_NAMES } from "./parts.ts"
import type { Kind, PartName } from "./parts.ts"

export type Picked = {
  /** The session's file, or why there is none. */
  session: { file: string } | { why: string }
  /** The other parts' files. */
  parts: string[]
  /** Why each part that has no file is missing. */
  missing: Partial<Record<Kind, string>>
}

/** A part's file in a folder of artifacts: `<part>-<run number>/results.json`. */
export function artifactIn(
  folder: string,
  name: PartName,
  runNumber?: string,
  list: (folder: string) => string[] = (at) =>
    existsSync(at) ? readdirSync(at) : [],
  exists: (file: string) => boolean = existsSync
): string | undefined {
  const match = list(folder).find((entry) =>
    runNumber === undefined
      ? new RegExp(`^${name}-\\d+$`).test(entry)
      : entry === `${name}-${runNumber}`
  )
  const file = match && path.join(folder, match, "results.json")
  return file && exists(file) ? file : undefined
}

export function pick({
  needs,
  runNumber,
  here,
  earlier,
  fromRun,
  find = artifactIn,
}: {
  /** Each part's job result, as `toJSON(needs)` gives it. */
  needs: Partial<Record<string, { result: string }>>
  runNumber: string
  here: string
  earlier?: string
  fromRun?: string
  find?: (
    folder: string,
    name: PartName,
    runNumber?: string
  ) => string | undefined
}): Picked {
  const picked: Picked = { session: { why: "" }, parts: [], missing: {} }
  for (const name of PART_NAMES) {
    const result = needs[name]?.result ?? "skipped"
    const file =
      result !== "skipped"
        ? find(here, name, runNumber)
        : fromRun && earlier
          ? find(earlier, name)
          : undefined
    const why =
      result !== "skipped"
        ? `its job ended in ${result}${result === "success" ? " but left no results" : ""}`
        : fromRun
          ? `it did not run here, and run ${fromRun} does not hold it`
          : "it was not chosen for this run"
    const kind = PARTS[name]
    if (kind === undefined) picked.session = file ? { file } : { why }
    else if (file) picked.parts.push(file)
    else picked.missing[kind] = why
  }
  return picked
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const option = (name: string) => {
    const index = args.indexOf(`--${name}`)
    const value = index < 0 ? undefined : args[index + 1]
    return value === "" ? undefined : value
  }
  try {
    const out = option("out")
    const here = option("here")
    const runNumber = option("run-number")
    if (!out || !here || !runNumber)
      throw new Error(
        "usage: bun src/join.ts --needs <json> --run-number <n> --here <folder> --out <folder>"
      )
    const picked = pick({
      needs: JSON.parse(option("needs") ?? "{}") as Record<
        string,
        { result: string }
      >,
      runNumber,
      here,
      earlier: option("earlier"),
      fromRun: option("from-run"),
    })
    if (!("file" in picked.session))
      throw new Error(
        `the session (bench) is not here: ${picked.session.why}; measure it again (bench.yml with parts: bench)`
      )
    for (const [kind, why] of Object.entries(picked.missing))
      console.error(`${kind}: ${why}`)
    writeResults(
      mergeParts(
        readResults(picked.session.file),
        picked.parts.map(readResults),
        {
          missing: picked.missing,
          without: withoutOptions(["--without", option("without") ?? ""]),
        }
      ),
      out
    )
  } catch (error) {
    fail(error)
  }
}
