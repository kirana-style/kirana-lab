import { describe, expect, it } from "vite-plus/test"

import { merge, mergeParts, missingOptions } from "../src/merge.ts"
import { renderReport } from "../src/report.ts"
import { conformanceOutcome, tabulate } from "../src/results.ts"
import type { Meta, Results } from "../src/results.ts"

const meta: Meta = {
  date: "2026-10-16T00:00:00.000Z",
  corpusCommit: "abcdef1234567",
  kirana: "0.2.2",
  targets: {},
  hardware: { cpu: "Session CPU", cores: 4, ramGb: 16, os: "Linux" },
  runtime: { node: "24.0.0", bun: "1.4.3" },
  runner: "ubuntu-26.04",
  rounds: { build: 3, runtime: 0, warmup: 1 },
  conformance: { web: "passed" },
}

const build = (corpus: string, kirana: number[], stylex: number[]) =>
  tabulate([
    {
      tier: "A",
      corpus,
      scenario: "build",
      metric: "build",
      unit: "ms",
      labels: ["cold"],
      samples: { kirana, stylex },
    },
    {
      tier: "B",
      corpus,
      scenario: "build",
      metric: "totalGzip",
      unit: "bytes",
      labels: ["minified"],
      samples: { kirana: [1000, 1000, 1000], stylex: [900, 900, 900] },
    },
  ])

const session: Results = {
  meta,
  ...build("three-way/web", [1000, 1010, 990], [3000, 3030, 2970]),
}

const curve: Results = {
  meta: {
    ...meta,
    hardware: { cpu: "Curve CPU", cores: 4, ramGb: 16, os: "Linux" },
    runner: "ubuntu-26.04 2",
    rounds: { build: 0, runtime: 0, warmup: 1, scaleCurve: 3 },
    part: "scaleCurve",
    conformance: {
      "scale-curve/100": "passed",
      "scale-curve/1000": "passed",
    },
  },
  rows: [
    ...build("scale-curve/100", [200, 210, 190], [800, 810, 790]).rows,
    ...build("scale-curve/1000", [900, 910, 890], [7000, 7010, 6990]).rows,
  ],
  comparisons: [
    ...build("scale-curve/100", [200, 210, 190], [800, 810, 790]).comparisons,
    ...build("scale-curve/1000", [900, 910, 890], [7000, 7010, 6990])
      .comparisons,
  ],
}

/** The previous release, built beside this one on a third runner (`run.ts --only-previous`). */
const previousPart: Results = {
  meta: {
    ...meta,
    hardware: { cpu: "Previous CPU", cores: 4, ramGb: 16, os: "Linux" },
    runner: "ubuntu-26.04 3",
    conformance: {},
    previous: { kirana: "0.2.1" },
    part: "previous",
  },
  ...tabulate([
    {
      tier: "A",
      corpus: "previous/total",
      scenario: "build",
      metric: "build",
      unit: "ms",
      labels: ["cold"],
      samples: {
        kirana: [1000, 1010, 990],
        "kirana-previous": [1100, 1110, 1090],
      },
    },
  ]),
}

describe("merge", () => {
  it("keeps each half's own corpora, and records the curve's machine beside the session's", () => {
    const merged = merge(session, curve)
    expect(new Set(merged.rows.map((row) => row.corpus))).toEqual(
      new Set(["three-way/web", "scale-curve/100", "scale-curve/1000"])
    )
    expect(merged.meta.hardware.cpu).toBe("Session CPU")
    expect(merged.meta.scaleCurve?.hardware.cpu).toBe("Curve CPU")
    expect(merged.meta.rounds.scaleCurve).toBe(3)
    expect(merged.meta.conformance).toEqual({
      web: "passed",
      "scale-curve/100": "passed",
      "scale-curve/1000": "passed",
    })
  })

  it("takes the previous release's builds from its own part, with its machine", () => {
    const merged = merge(session, curve, previousPart)
    expect(new Set(merged.rows.map((row) => row.corpus))).toEqual(
      new Set([
        "three-way/web",
        "scale-curve/100",
        "scale-curve/1000",
        "previous/total",
      ])
    )
    expect(merged.meta.previous).toEqual({
      kirana: "0.2.1",
      machine: {
        hardware: { cpu: "Previous CPU", cores: 4, ramGb: 16, os: "Linux" },
        runner: "ubuntu-26.04 3",
      },
    })
    expect(merged.meta.scaleCurve?.hardware.cpu).toBe("Curve CPU")
    const report = renderReport(merged)
    expect(report).toContain("Kirana 0.2.2 over Kirana 0.2.1")
    expect(report).toContain("on their own runner (Previous CPU, 4 cores)")
    // A part that is neither is refused.
    expect(() => merge(session, session)).toThrow("a part must be")
  })

  it("takes conformance from its own part, over the session's not run", () => {
    const measuring: Results = {
      ...session,
      meta: {
        ...meta,
        conformance: { web: "not run", "large-dom": "not run" },
        editorFailed:
          "the language server did not answer workspace/symbol within 120 s",
      },
    }
    const checked: Results = {
      meta: {
        ...meta,
        hardware: { cpu: "Conformance CPU", cores: 4, ramGb: 16, os: "Linux" },
        conformance: { web: "passed", "large-dom": "failed" },
        part: "conformance",
      },
      rows: [],
      comparisons: [],
    }
    const merged = merge(measuring, curve, checked)
    expect(merged.meta.conformance).toEqual({
      web: "passed",
      "large-dom": "failed",
      "scale-curve/100": "passed",
      "scale-curve/1000": "passed",
    })
    // It measured nothing: the session's rows and machine stand.
    expect(merged.rows).toHaveLength(session.rows.length + curve.rows.length)
    expect(merged.meta.hardware.cpu).toBe("Session CPU")
    // An editor that stopped answering is said, not left out.
    expect(renderReport(merged)).toContain(
      "Kirana's own language server was not measured: the language server did not answer workspace/symbol within 120 s."
    )
  })

  it("refuses halves that measured different releases", () => {
    expect(() =>
      merge(session, { ...curve, meta: { ...curve.meta, kirana: "0.2.1" } })
    ).toThrow("different releases")
  })

  it("reports the curve at every size, on its own machine", () => {
    const report = renderReport(merge(session, curve))
    expect(report).toContain("## Scale curve")
    expect(report).toContain("on its own runner (Curve CPU, 4 cores)")
    expect(report).toContain("| | 100 | 1,000 |")
    expect(report).toContain("| Kirana ÷ StyleX | 0.25×")
    expect(report).toContain("### `scale-curve`, 1,000 components")
    expect(report).toContain("3 cold builds at each scale-curve size")
    // The curve's sizes are not repeated under the session's own tables.
    expect(report.indexOf("### `scale-curve`, 100 components")).toBeGreaterThan(
      report.indexOf("## Scale curve")
    )
    expect(renderReport(session)).not.toContain("Scale curve")
    // Without a runner, both halves ran on one machine: nothing to tell apart.
    const local = { ...curve, meta: { ...curve.meta, runner: undefined } }
    expect(renderReport(merge(session, local))).not.toContain("its own runner")
  })
})

describe("merge, with a part that stopped", () => {
  const stopped = {
    planned: ["builds" as const, "runtime" as const, "editor" as const],
    completed: ["builds" as const],
    failed: {
      phase: "runtime" as const,
      error: "a server did not start\nits output",
    },
  }

  it("refuses a partial session or scale curve: nothing is published without them", () => {
    expect(() =>
      merge({ ...session, meta: { ...meta, partial: stopped } }, curve)
    ).toThrow(
      "the session is partial, its run stopped in runtime (a server did not start); it finished builds"
    )
    expect(() =>
      merge(session, {
        ...curve,
        meta: {
          ...curve.meta,
          partial: { planned: ["scale-curve"], completed: [] },
        },
      })
    ).toThrow(
      "the scale curve is partial, its run was stopped before it ended; no phase finished"
    )
  })

  it("leaves out a partial previous release or conformance, and the report says why", () => {
    const merged = merge(
      { ...session, meta: { ...meta, conformance: { web: "not run" } } },
      curve,
      {
        ...previousPart,
        meta: {
          ...previousPart.meta,
          partial: { planned: ["builds"], completed: [] },
        },
      },
      {
        meta: {
          ...meta,
          conformance: { web: "passed" },
          part: "conformance",
          partial: {
            planned: ["builds", "conformance", "large-dom"],
            completed: ["builds", "conformance"],
          },
        },
        rows: [],
        comparisons: [],
      }
    )
    expect(merged.rows.some((row) => row.corpus.startsWith("previous/"))).toBe(
      false
    )
    expect(merged.meta.previous).toBeUndefined()
    // Not the partial part's "passed": the session stays unchecked, so it is a prerelease.
    expect(merged.meta.conformance.web).toBe("not run")
    expect(merged.meta.missingParts).toEqual({
      previous:
        "its part is partial, its run was stopped before it ended; no phase finished",
      conformance:
        "its part is partial, its run was stopped before it ended; it finished builds, conformance",
    })
    const report = renderReport(merged)
    expect(report).toContain(
      "## Against the previous release\n\nNot in this session: its part is partial"
    )
    expect(report).toContain(
      "Conformance is not in this session: its part is partial"
    )
  })

  it("says why a part the workflow could not hand over is missing", () => {
    const merged = mergeParts(session, [curve], {
      missing: missingOptions([
        "--missing",
        "previous=its job ended in failure",
      ]),
    })
    expect(merged.meta.missingParts).toEqual({
      previous: "its job ended in failure",
    })
    expect(renderReport(merged)).toContain(
      "Not in this session: its job ended in failure."
    )
    // A part that is there after all wins over the note.
    expect(
      mergeParts(session, [curve, previousPart], {
        missing: { previous: "its job ended in failure" },
      }).meta.missingParts
    ).toBeUndefined()
    expect(() => missingOptions(["--missing", "curve=why"])).toThrow(
      "--missing wants previous=<why> or conformance=<why>"
    )
  })

  it("keeps why a conformance run gave no verdict, and drops it with the outcome it explained", () => {
    const measuring: Results = {
      ...session,
      meta: {
        ...meta,
        conformance: { web: "failed", blocks: "not run" },
        conformanceFailures: { web: "could not run (exit 2)" },
      },
    }
    const checked: Results = {
      meta: {
        ...meta,
        conformance: { web: "passed", blocks: "failed" },
        conformanceFailures: {
          blocks: "timed out: it did not finish within 90 min",
        },
        part: "conformance",
      },
      rows: [],
      comparisons: [],
    }
    const merged = merge(measuring, curve, checked)
    expect(merged.meta.conformanceFailures).toEqual({
      blocks: "timed out: it did not finish within 90 min",
    })
    expect(renderReport(merged)).toContain(
      "`blocks` (failed: timed out: it did not finish within 90 min)"
    )
  })
})

describe("conformanceOutcome", () => {
  it("reads a difference as failed and says nothing more", () => {
    const lines: string[] = []
    const log = (line: string) => lines.push(line)
    expect(conformanceOutcome(0, "web", log)).toBe("passed")
    expect(conformanceOutcome(1, "web", log)).toBe("failed")
    expect(lines).toEqual([])
  })

  it("names a run that could not be made, and still records it as failed", () => {
    const lines: string[] = []
    const log = (line: string) => lines.push(line)
    expect(conformanceOutcome(2, "blocks", log)).toBe("failed")
    expect(conformanceOutcome(null, "blocks", log)).toBe("failed")
    expect(lines[0]).toContain("conformance could not run for blocks (exit 2)")
    expect(lines[1]).toContain("(stopped by a signal)")
  })
})
