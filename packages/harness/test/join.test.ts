import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterAll, describe, expect, it } from "vite-plus/test"

import { artifactIn, pick } from "../src/join.ts"

describe("artifactIn", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "join-"))
  afterAll(() => rmSync(folder, { recursive: true, force: true }))
  for (const name of [
    "curve-conformance-41",
    "scale-curve-41",
    "bench-40",
    "results-41",
  ]) {
    mkdirSync(path.join(folder, name))
    writeFileSync(path.join(folder, name, "results.json"), "{}")
  }
  mkdirSync(path.join(folder, "runtime-41"))

  it("finds a part by its name and this run's number, never another part's", () => {
    expect(artifactIn(folder, "scale-curve", "41")).toBe(
      path.join(folder, "scale-curve-41", "results.json")
    )
    // `conformance-*` is not `curve-conformance-*`.
    expect(artifactIn(folder, "conformance", "41")).toBeUndefined()
    expect(artifactIn(folder, "bench", "41")).toBeUndefined()
    // A folder without its file is no part.
    expect(artifactIn(folder, "runtime", "41")).toBeUndefined()
  })

  it("finds an earlier run's part whatever its number", () => {
    expect(artifactIn(folder, "bench")).toBe(
      path.join(folder, "bench-40", "results.json")
    )
    expect(artifactIn(path.join(folder, "absent"), "bench")).toBeUndefined()
  })
})

describe("pick", () => {
  /** The files each folder holds, by part. */
  const holding =
    (files: Record<string, string[]>) =>
    (folder: string, name: string, run?: string) =>
      files[folder]?.includes(name)
        ? `${folder}/${name}-${run ?? "7"}/results.json`
        : undefined

  it("takes this run's parts, hands a failed part's partial file over, and says why the rest are missing", () => {
    const picked = pick({
      needs: {
        session: { result: "success" },
        bench: { result: "success" },
        runtime: { result: "failure" },
        "large-dom": { result: "failure" },
        "scale-curve": { result: "success" },
        "curve-conformance": { result: "cancelled" },
        previous: { result: "skipped" },
        conformance: { result: "success" },
      },
      runNumber: "9",
      here: "here",
      find: holding({
        here: ["bench", "runtime", "scale-curve", "conformance"],
      }),
    })
    expect(picked.session).toEqual({ file: "here/bench-9/results.json" })
    expect(picked.parts).toEqual([
      "here/runtime-9/results.json",
      "here/scale-curve-9/results.json",
      "here/conformance-9/results.json",
    ])
    expect(picked.missing).toEqual({
      largeDom: "its job ended in failure",
      curveConformance: "its job ended in cancelled",
      previous: "it was not chosen for this run",
    })
  })

  it("takes the parts not run here from the earlier run, and only those", () => {
    const picked = pick({
      needs: {
        bench: { result: "skipped" },
        runtime: { result: "success" },
        "large-dom": { result: "skipped" },
        "scale-curve": { result: "skipped" },
        "curve-conformance": { result: "skipped" },
        previous: { result: "skipped" },
        conformance: { result: "failure" },
      },
      runNumber: "9",
      here: "here",
      earlier: "earlier",
      fromRun: "123",
      find: holding({
        here: ["runtime"],
        // A run from before the split: no large-dom or curve conformance of its own.
        earlier: ["bench", "runtime", "scale-curve", "previous", "conformance"],
      }),
    })
    expect(picked.session).toEqual({ file: "earlier/bench-7/results.json" })
    expect(picked.parts).toEqual([
      "here/runtime-9/results.json",
      "earlier/scale-curve-7/results.json",
      "earlier/previous-7/results.json",
    ])
    expect(picked.missing).toEqual({
      largeDom: "it did not run here, and run 123 does not hold it",
      curveConformance: "it did not run here, and run 123 does not hold it",
      // A part that failed here is not taken from the earlier run.
      conformance: "its job ended in failure",
    })
  })

  it("says why the session is not there", () => {
    expect(
      pick({
        needs: { bench: { result: "success" } },
        runNumber: "9",
        here: "here",
        find: () => undefined,
      }).session
    ).toEqual({ why: "its job ended in success but left no results" })
  })
})
