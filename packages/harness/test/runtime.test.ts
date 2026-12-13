import { describe, expect, it } from "vite-plus/test"

import { record } from "../bench/runtime.ts"
import type { RuntimeMissing, RuntimeSamples } from "../bench/runtime.ts"

const empty = (): RuntimeSamples => ({
  scheme: [],
  schemeRecalcs: [],
  hover: [],
  hoverRecalcs: [],
  layout: [],
  framesP95: [],
})

const sample = {
  scheme: 120,
  schemeRecalcs: 10,
  state: 9.5,
  stateRecalcs: 19,
  layout: 11.2,
  frames: [16, 17, 18, 40],
}

describe("record", () => {
  it("keeps every number of a run whose hovers all happened", () => {
    const into = empty()
    const missing: RuntimeMissing = {}
    record(into, missing, sample, 0)
    expect(into).toEqual({
      scheme: [120],
      schemeRecalcs: [10],
      hover: [9.5],
      hoverRecalcs: [19],
      layout: [11.2],
      framesP95: [40],
    })
    expect(missing).toEqual({})
  })

  it("records a failed hover as missing, never as the 0 a hover that did not happen reads as", () => {
    const into = empty()
    const missing: RuntimeMissing = {}
    record(
      into,
      missing,
      {
        ...sample,
        state: 0,
        stateRecalcs: 0,
        layout: 4.1,
        hoverFailed: "locator.hover: Timeout 5000ms exceeded.",
      },
      2
    )
    expect(into.hover).toEqual([])
    expect(into.hoverRecalcs).toEqual([])
    // The layout spans the hovers, so it is not this run's either.
    expect(into.layout).toEqual([])
    expect(into.scheme).toEqual([120])
    const why =
      "round 3: the hover failed (locator.hover: Timeout 5000ms exceeded.)"
    expect(missing).toEqual({
      hover: [why],
      hoverRecalcs: [why],
      layout: [why],
    })
  })
})
