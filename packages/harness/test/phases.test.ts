import { mkdtempSync, readFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { runPhases, writeAtomic } from "../src/phases.ts"
import type { PartialSession, PhaseTime } from "../src/results.ts"

const folder = () => mkdtempSync(path.join(tmpdir(), "kirana-lab-phases-"))

describe("writeAtomic", () => {
  it("replaces the file whole and leaves no temporary file beside it", () => {
    const directory = folder()
    const file = path.join(directory, "results.json")
    writeAtomic(file, "first\n")
    writeAtomic(file, "second\n")
    expect(readFileSync(file, "utf8")).toBe("second\n")
    expect(readdirSync(directory)).toEqual(["results.json"])
  })
})

describe("runPhases", () => {
  it("saves after every phase, partial until the last is done", async () => {
    const saved: (PartialSession | undefined)[] = []
    await runPhases(
      [
        { phase: "builds", run: () => {} },
        { phase: "runtime", run: async () => {} },
        { phase: "editor", run: () => {} },
      ],
      (partial) => saved.push(partial)
    )
    expect(saved).toEqual([
      { planned: ["builds", "runtime", "editor"], completed: ["builds"] },
      {
        planned: ["builds", "runtime", "editor"],
        completed: ["builds", "runtime"],
      },
      undefined,
    ])
  })

  it("keeps what the phases before a failure measured, and names the one that failed", async () => {
    const directory = folder()
    const file = path.join(directory, "results.json")
    const measured: string[] = []
    const save = (partial: PartialSession | undefined) =>
      writeAtomic(file, JSON.stringify({ measured, partial }))
    await expect(
      runPhases(
        [
          { phase: "builds", run: () => void measured.push("builds") },
          {
            phase: "runtime",
            run: () => {
              throw new Error(
                "http://localhost:3401 did not answer\nits output"
              )
            },
          },
          { phase: "editor", run: () => void measured.push("editor") },
        ],
        save
      )
    ).rejects.toThrow("did not answer")
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      measured: ["builds"],
      partial: {
        planned: ["builds", "runtime", "editor"],
        completed: ["builds"],
        failed: {
          phase: "runtime",
          error: "http://localhost:3401 did not answer\nits output",
        },
      },
    })
  })

  it("saves a session with nothing to run as whole", async () => {
    const saved: (PartialSession | undefined)[] = []
    await runPhases([], (partial) => saved.push(partial))
    expect(saved).toEqual([undefined])
  })

  it("records when each phase started and ended, the failed one included", async () => {
    let clock = 0
    const now = () => new Date(Date.UTC(2026, 11, 13, 0, 0, clock++))
    const saved: PhaseTime[][] = []
    await expect(
      runPhases(
        [
          { phase: "builds", run: () => {} },
          {
            phase: "runtime",
            run: () => {
              throw new Error("no browser")
            },
          },
        ],
        (_, phases) => saved.push(phases),
        now
      )
    ).rejects.toThrow("no browser")
    expect(saved).toEqual([
      [
        {
          phase: "builds",
          started: "2026-12-13T00:00:00.000Z",
          ended: "2026-12-13T00:00:01.000Z",
        },
      ],
      [
        {
          phase: "builds",
          started: "2026-12-13T00:00:00.000Z",
          ended: "2026-12-13T00:00:01.000Z",
        },
        {
          phase: "runtime",
          started: "2026-12-13T00:00:02.000Z",
          ended: "2026-12-13T00:00:03.000Z",
        },
      ],
    ])
  })
})
