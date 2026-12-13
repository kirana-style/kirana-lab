import { describe, expect, it } from "vite-plus/test"

import {
  merge,
  mergeParts,
  missingOptions,
  withoutOptions,
} from "../src/merge.ts"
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

/** One implementation pair's browser cell, tier C, on `corpus`. */
const browser = (corpus: string, metric: string, kirana: number[]) =>
  tabulate([
    {
      tier: "C",
      corpus,
      scenario: "CPU throttled 4×, about 6000 elements",
      metric,
      unit: "ms",
      labels: ["throttle-4"],
      samples: { kirana, stylex: kirana.map((value) => value * 2) },
    },
  ])

const join = (...parts: ReturnType<typeof tabulate>[]) => ({
  rows: parts.flatMap((part) => part.rows),
  comparisons: parts.flatMap((part) => part.comparisons),
})

/**
 * A session as one job measured it until the browser and the large-dom table had parts of their
 * own: the builds, the browser and the table on one machine.
 */
const session: Results = {
  meta,
  ...join(
    build("three-way/web", [1000, 1010, 990], [3000, 3030, 2970]),
    browser("three-way/web", "scheme", [10, 11, 9]),
    browser("large-dom/1000", "filter", [50, 51, 49])
  ),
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
      new Set([
        "three-way/web",
        "large-dom/1000",
        "scale-curve/100",
        "scale-curve/1000",
      ])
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
        "large-dom/1000",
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
      'not a part: "curve"; one of runtime, large-dom, scale-curve, curve-conformance, previous, conformance'
    )
    expect(() => missingOptions(["--missing", "previous"])).toThrow(
      "--missing wants <part>=<why>"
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

describe("merge, with the browser, large-dom and the curve's conformance as parts of their own", () => {
  const machine = (cpu: string) => ({
    hardware: { cpu, cores: 4, ramGb: 16, os: "Linux" },
    runner: `ubuntu26 ${cpu}`,
  })
  /** The bench part: the builds and the editor, and conformance not run there. */
  const builds: Results = {
    meta: {
      ...meta,
      conformance: { web: "not run" },
      rounds: { build: 3, runtime: 0, warmup: 1, editor: 3 },
    },
    ...build("three-way/web", [1000, 1010, 990], [3000, 3030, 2970]),
  }
  const runtimePart: Results = {
    meta: {
      ...meta,
      ...machine("Browser CPU"),
      runtime: { node: "24.0.0", bun: "1.4.3", chrome: "150.0.1" },
      rounds: { build: 3, runtime: 20, warmup: 1 },
      conformance: { web: "not run" },
      part: "runtime",
      missing: [
        {
          tier: "C",
          corpus: "three-way/web",
          scenario: "CPU throttled 4×, about 6000 elements",
          metric: "scheme",
          target: "stylex",
          rounds: ["round 2: the hover target was not found"],
        },
      ],
    },
    ...join(
      browser("three-way/web", "scheme", [12, 13, 11]),
      // Not its own: a part's rows outside its corpora are never taken.
      build("three-way/blocks", [1, 1, 1], [2, 2, 2])
    ),
  }
  const largeDomPart: Results = {
    meta: {
      ...meta,
      ...machine("Table CPU"),
      runtime: { node: "24.0.0", bun: "1.4.3", chrome: "150.0.2" },
      rounds: { build: 3, runtime: 0, warmup: 1, largeDom: 20 },
      conformance: { "large-dom": "not run" },
      part: "largeDom",
    },
    ...join(
      build("large-dom", [100, 100, 100], [90, 90, 90]),
      browser("large-dom/1000", "filter", [50, 51, 49])
    ),
  }
  const measuredCurve: Results = {
    ...curve,
    meta: {
      ...curve.meta,
      conformance: {
        "scale-curve/100": "not run",
        "scale-curve/1000": "not run",
      },
    },
  }
  const curveChecked: Results = {
    meta: {
      ...meta,
      ...machine("Check CPU"),
      conformance: {
        "scale-curve/100": "passed",
        "scale-curve/1000": "failed",
      },
      conformanceFailures: { "scale-curve/1000": "could not run (exit 2)" },
      part: "curveConformance",
    },
    rows: [],
    comparisons: [],
  }
  const checked: Results = {
    meta: {
      ...meta,
      conformance: { web: "passed", "large-dom": "passed" },
      part: "conformance",
    },
    rows: [],
    comparisons: [],
  }
  const all = [runtimePart, largeDomPart, measuredCurve, curveChecked, checked]

  it("takes each part's corpora, rounds and machine, the browser's Chrome first", () => {
    const merged = merge(builds, ...all)
    expect(
      new Set(merged.rows.map((row) => `${row.tier} ${row.corpus}`))
    ).toEqual(
      new Set([
        "A three-way/web",
        "B three-way/web",
        "C three-way/web",
        "B large-dom",
        "A large-dom",
        "C large-dom/1000",
        "A scale-curve/100",
        "B scale-curve/100",
        "A scale-curve/1000",
        "B scale-curve/1000",
      ])
    )
    expect(merged.meta.rounds).toEqual({
      build: 3,
      runtime: 20,
      warmup: 1,
      editor: 3,
      largeDom: 20,
      scaleCurve: 3,
    })
    expect(merged.meta.runtime.chrome).toBe("150.0.1")
    expect(merged.meta.hardware.cpu).toBe("Session CPU")
    expect(merged.meta.machines).toEqual({
      runtime: { ...machine("Browser CPU"), chrome: "150.0.1" },
      largeDom: { ...machine("Table CPU"), chrome: "150.0.2" },
    })
    expect(merged.meta.missing).toEqual(runtimePart.meta.missing)
    expect(merged.meta.missingParts).toBeUndefined()
    const report = renderReport(merged)
    expect(report).toContain(
      "| Browser | its own runner, ubuntu26 Browser CPU: Browser CPU, 4 cores, 16 GB |"
    )
    expect(report).toContain(
      "| large-dom | its own runner, ubuntu26 Table CPU: Table CPU, 4 cores, 16 GB |"
    )
    expect(report).toContain(
      "These ran on runners of their own, named above the tables"
    )
    // Every part on one machine, without a runner: nothing to tell apart.
    const local = (part: Results) => ({
      ...part,
      meta: { ...part.meta, runner: undefined },
    })
    const together = renderReport(
      merge(builds, local(runtimePart), local(largeDomPart), measuredCurve)
    )
    expect(together).not.toContain("| Browser |")
    expect(together).not.toContain("These ran on runners of their own")
  })

  it("lets a conformance part's outcome stand over a measuring part's not run, in any order", () => {
    const expected = {
      web: "passed",
      "large-dom": "passed",
      "scale-curve/100": "passed",
      "scale-curve/1000": "failed",
    }
    expect(merge(builds, ...all).meta.conformance).toEqual(expected)
    const reversed = merge(builds, ...[...all].reverse())
    expect(reversed.meta.conformance).toEqual(expected)
    expect(reversed.meta.conformanceFailures).toEqual({
      "scale-curve/1000": "could not run (exit 2)",
    })
  })

  it("keeps the curve unchecked, and says why, when its conformance is missing", () => {
    const merged = mergeParts(
      builds,
      [runtimePart, largeDomPart, measuredCurve, checked],
      { missing: { curveConformance: "its job ended in failure" } }
    )
    expect(merged.meta.conformance["scale-curve/100"]).toBe("not run")
    expect(merged.meta.missingParts).toEqual({
      curveConformance: "its job ended in failure",
    })
    expect(renderReport(merged)).toContain(
      "The scale curve's conformance is not in this session: its job ended in failure."
    )
    // A curve from before the split carries its own outcomes: nothing is missing.
    expect(
      mergeParts(builds, [runtimePart, largeDomPart, curve, checked], {
        missing: { curveConformance: "it did not run here" },
      }).meta.missingParts
    ).toBeUndefined()
  })

  it("refuses a session without the browser, the large-dom table or the scale curve", () => {
    expect(() =>
      mergeParts(builds, [largeDomPart, measuredCurve], {
        missing: { runtime: "its job ended in failure" },
      })
    ).toThrow(
      "the browser is not in this session (its job ended in failure): measure it again (bench.yml with parts: runtime, from-run naming this run) before publishing"
    )
    expect(() => merge(builds, runtimePart, measuredCurve)).toThrow(
      "the large-dom table is not in this session: measure it again (bench.yml with parts: large-dom, from-run naming this run) before publishing, or publish without it (publish-without: large-dom)"
    )
    expect(() =>
      merge(builds, runtimePart, largeDomPart, {
        ...measuredCurve,
        meta: {
          ...measuredCurve.meta,
          partial: { planned: ["scale-curve"], completed: [] },
        },
      })
    ).toThrow(
      "the scale curve is partial, its run was stopped before it ended; no phase finished: measure it again (bench.yml with parts: scale-curve, from-run naming this run) before publishing, or publish without it (publish-without: scale-curve)"
    )
    expect(() =>
      mergeParts(builds, [largeDomPart, measuredCurve], {
        without: ["runtime"],
      })
    ).toThrow(
      "a session is never published without the browser: only large-dom or scale-curve"
    )
  })

  it("publishes without the curve or the large-dom table only when asked, and says so", () => {
    const merged = mergeParts(
      builds,
      [
        runtimePart,
        {
          ...largeDomPart,
          meta: {
            ...largeDomPart.meta,
            partial: {
              planned: ["large-dom"],
              completed: [],
              failed: { phase: "large-dom", error: "a server did not start" },
            },
          },
        },
        checked,
      ],
      {
        missing: { scaleCurve: "its job ended in failure" },
        without: withoutOptions([
          "--without",
          "scale-curve",
          "--without",
          "large-dom",
        ]),
      }
    )
    expect(merged.rows.some((row) => row.corpus.startsWith("large-dom"))).toBe(
      false
    )
    expect(merged.meta.missingParts).toEqual({
      largeDom:
        "its part is partial, its run stopped in large-dom (a server did not start); no phase finished",
      scaleCurve: "its job ended in failure",
    })
    const report = renderReport(merged)
    expect(report).toContain(
      "## Scale curve\n\nNot in this session: its job ended in failure. It was published without it on purpose; the other sections stand."
    )
    expect(report).toContain(
      "The large-dom table is not in this session: its part is partial"
    )
    expect(() => withoutOptions(["--without", "runtime"])).toThrow(
      '--without: "runtime" is not one of large-dom, scale-curve'
    )
  })

  it("replaces an older session's browser with a part measured again, and keeps the rest", () => {
    const older: Results = {
      ...session,
      meta: {
        ...session.meta,
        rounds: { build: 3, runtime: 20, warmup: 1, largeDom: 20 },
        runtime: { node: "24.0.0", bun: "1.4.3", chrome: "149.0.0" },
        missing: [
          { ...runtimePart.meta.missing![0]!, rounds: ["round 1: older"] },
        ],
      },
    }
    const merged = merge(older, runtimePart, curve)
    const scheme = merged.rows.filter(
      (row) => row.metric === "scheme" && row.target === "kirana"
    )
    expect(scheme.map((row) => row.samples)).toEqual([[12, 13, 11]])
    expect(merged.meta.missing).toEqual(runtimePart.meta.missing)
    expect(merged.meta.runtime.chrome).toBe("150.0.1")
    // Its large-dom table stands, measured with the rest of it.
    expect(merged.rows.some((row) => row.corpus === "large-dom/1000")).toBe(
      true
    )
    expect(merged.meta.machines?.largeDom).toBeUndefined()
    // It checked its apps itself: conformance is not missing.
    expect(
      mergeParts(older, [runtimePart, curve], {
        missing: { conformance: "it did not run here" },
      }).meta.missingParts
    ).toBeUndefined()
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
