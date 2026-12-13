import { describe, expect, it } from "vite-plus/test"

import { BUILD_METRICS } from "../bench/slice.ts"
import type { BuildSamples } from "../bench/slice.ts"
import { measureScaleCurve } from "../src/scale-curve.ts"

describe("measureScaleCurve", () => {
  it("warms up before its first size only, and builds every size for every round", () => {
    const calls: { warmup: number | undefined; rounds: number }[] = []
    const written: number[] = []
    measureScaleCurve({
      roots: { kirana: "/kirana", stylex: "/stylex" },
      targets: ["kirana", "stylex"],
      sizes: [10000, 100, 1000],
      rounds: 3,
      warmup: 1,
      conformance: false,
      write: (size) => written.push(size),
      measure: ({ labels, warmup, rounds }) => {
        calls.push({ warmup, rounds })
        const samples = () =>
          Object.fromEntries(
            Object.keys(BUILD_METRICS).map((metric) => [metric, [1, 2, 3]])
          ) as BuildSamples
        return {
          "scale-curve": Object.fromEntries(
            labels.map(([label]) => [label, samples()])
          ),
        }
      },
    })
    expect(written).toEqual([100, 1000, 10000])
    expect(calls).toEqual([
      { warmup: 1, rounds: 3 },
      { warmup: 0, rounds: 3 },
      { warmup: 0, rounds: 3 },
    ])
  })
})
