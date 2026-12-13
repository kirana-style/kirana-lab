/**
 * What one run of `run.ts` does, from its flags: a whole session, or one part of a CI session
 * (`--only-…`, `src/parts.ts`), and within it which phases run and how.
 */
import type { Kind } from "./parts.ts"

/** Each `--only-…` flag and the part it runs. */
export const ONLY = {
  "only-runtime": "runtime",
  "only-large-dom": "largeDom",
  "only-scale-curve": "scaleCurve",
  "only-curve-conformance": "curveConformance",
  "only-previous": "previous",
  "only-conformance": "conformance",
} as const satisfies Record<string, Kind>

export type Plan = {
  /** The part this run is, or none for a whole session. */
  part?: Kind
  /** The apps built in the builds phase; none, no builds phase. */
  apps: string[]
  /**
   * `measure`: the rounds, after the warm-up, every round kept. `once`: one build of each, for
   * conformance or the browser to read, and no number taken from it.
   */
  builds: "measure" | "once"
  /** Conformance on what was built: the apps, the large-dom app and each scale-curve size. */
  conformance: boolean
  /** The browser (tier C) on the runtime app. */
  runtime: boolean
  /** `measure`: built once and driven in the browser. `once`: built once, for conformance only. */
  largeDom: "measure" | "once" | false
  /** `measure`: every size built for the rounds. `check`: every size built once and compared. */
  scaleCurve: "measure" | "check" | false
  /** The editor (tier D). */
  editor: boolean
}

export function plan(
  flag: (name: string) => boolean,
  { apps, runtimeApp }: { apps: string[]; runtimeApp: string }
): Plan {
  const only = (Object.keys(ONLY) as (keyof typeof ONLY)[]).filter(flag)
  if (only.length > 1)
    throw new Error(
      `run.ts measures one part at a time: ${only.map((name) => `--${name}`).join(" and ")}`
    )
  const part = only[0] && ONLY[only[0]]
  const checked = !flag("no-conformance")
  const none: Plan = {
    part,
    apps: [],
    builds: "measure",
    conformance: checked,
    runtime: false,
    largeDom: false,
    scaleCurve: false,
    editor: false,
  }
  switch (part) {
    case undefined:
      return {
        apps,
        builds: "measure",
        conformance: checked,
        runtime: !flag("no-runtime"),
        largeDom: flag("no-large-dom") ? false : "measure",
        scaleCurve: flag("no-scale-curve") ? false : "measure",
        editor: !flag("no-editor"),
      }
    // The runtime app built once by every implementation, then opened in the browser.
    case "runtime":
      return { ...none, apps: [runtimeApp], builds: "once", runtime: true }
    case "largeDom":
      return { ...none, largeDom: "measure" }
    case "scaleCurve":
      return { ...none, scaleCurve: "measure" }
    // Checking is all it does: `--no-conformance` would leave it nothing to do.
    case "curveConformance":
      return { ...none, conformance: true, scaleCurve: "check" }
    case "previous":
      return { ...none, apps, conformance: false }
    case "conformance":
      return {
        ...none,
        apps,
        builds: "once",
        largeDom: flag("no-large-dom") ? false : "once",
      }
  }
}
