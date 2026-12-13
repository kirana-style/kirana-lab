/**
 * The parts of a CI session (`bench.yml`), each a job on a runner of its own: the name the
 * workflow, its `parts` and `publish-without` inputs and its artifacts use, and the kind a part's
 * file names itself by (`meta.part`, written by `run.ts --only-…`). `bench` is the session the
 * others join (`src/merge.ts`): it carries no `meta.part`.
 */
import type { Meta } from "./results.ts"

/** A part's kind, as its file names it. */
export type Kind = NonNullable<Meta["part"]>

/** Every part, in the order the workflow lists them, with the kind of its file. */
export const PARTS = {
  bench: undefined,
  runtime: "runtime",
  "large-dom": "largeDom",
  "scale-curve": "scaleCurve",
  "curve-conformance": "curveConformance",
  previous: "previous",
  conformance: "conformance",
} as const satisfies Record<string, Kind | undefined>
export type PartName = keyof typeof PARTS

export const PART_NAMES = Object.keys(PARTS) as PartName[]

/** A kind's name in the workflow. */
export const nameOf = (kind: Kind): PartName =>
  PART_NAMES.find((name) => PARTS[name] === kind)!

/**
 * The parts Kirana's site reads, so a session is not published without them: the browser (its
 * headline and tables), and the large-dom table and the scale curve, which the site shows.
 */
export const REQUIRED: readonly Kind[] = ["runtime", "largeDom", "scaleCurve"]

/**
 * Of those, the ones the maintainer may publish a session without, by naming them
 * (`publish-without`): the site says such a run did not measure them. The browser is not one:
 * the site's headline reads it.
 */
export const MAY_GO_WITHOUT: readonly PartName[] = ["large-dom", "scale-curve"]

/**
 * A comma-separated list of part names, each checked against `allowed`: a misspelt name stops the
 * run before anything is measured, rather than leaving its part out without a word.
 */
export function partList(
  input: string,
  allowed: readonly PartName[],
  what: string
): PartName[] {
  const names = input
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
  const unknown = names.filter(
    (name) => !(allowed as readonly string[]).includes(name)
  )
  if (unknown.length > 0)
    throw new Error(
      `${what}: ${unknown.map((name) => JSON.stringify(name)).join(", ")} ${unknown.length === 1 ? "is" : "are"} not one of ${allowed.join(", ")}`
    )
  return allowed.filter((name) => names.includes(name))
}

/** The parts a run measures: those named, or every part when none is. */
export function partsToRun(input: string): PartName[] {
  const named = partList(input, PART_NAMES, "parts")
  return named.length > 0 ? named : [...PART_NAMES]
}
