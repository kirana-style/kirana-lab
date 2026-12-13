import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { checkConformance } from "../src/check-conformance.ts"
import { conformanceFailure } from "../src/results.ts"

/** A stand-in for `conformance/run.ts`: a script of the given body, run as it would be. */
function script(body: string) {
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), "kirana-lab-conformance-")),
    "run.mjs"
  )
  writeFileSync(file, body)
  return file
}

describe("checkConformance", () => {
  it("stops a run past its time limit and records it as failed, named as timed out", () => {
    const lines: string[] = []
    const started = performance.now()
    const checked = checkConformance("blocks", {
      script: script("setTimeout(() => {}, 60_000)\n"),
      timeout: 1000,
      log: (line) => lines.push(line),
    })
    expect(performance.now() - started).toBeLessThan(30_000)
    expect(checked).toEqual({
      outcome: "failed",
      failure: "timed out: it did not finish within 1 s",
    })
    expect(lines.join("\n")).toContain("conformance for blocks timed out")
  })

  it("reads a difference as failed with no reason, and a run that could not be made with one", () => {
    const log = () => {}
    expect(
      checkConformance("web", { script: script("process.exit(0)\n"), log })
    ).toEqual({ outcome: "passed" })
    expect(
      checkConformance("web", { script: script("process.exit(1)\n"), log })
    ).toEqual({ outcome: "failed" })
    expect(
      checkConformance("web", { script: script("process.exit(2)\n"), log })
    ).toEqual({ outcome: "failed", failure: "could not run (exit 2)" })
  })
})

describe("conformanceFailure", () => {
  it("names a time limit in minutes, and a signal by its name", () => {
    expect(
      conformanceFailure({ status: null, timedOut: true, limit: 90 * 60_000 })
    ).toBe("timed out: it did not finish within 90 min")
    expect(conformanceFailure({ status: null, signal: "SIGKILL" })).toBe(
      "could not run (stopped by SIGKILL)"
    )
    expect(conformanceFailure({ status: 1 })).toBeUndefined()
  })
})
