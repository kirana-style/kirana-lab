import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { hovers, nextFrames, record } from "../bench/runtime.ts"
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

/** A page and a target that write down what the hovers did to them, in order. */
function recorded(fail?: (hover: number) => string | undefined) {
  const log: string[] = []
  let count = 0
  const page = {
    evaluate: async (work: unknown) => {
      log.push(work === nextFrames ? "frames" : "evaluate")
    },
    mouse: { move: async (x: number, y: number) => log.push(`move ${x},${y}`) },
  }
  const target = {
    hover: async () => {
      count += 1
      log.push("hover")
      const why = fail?.(count)
      if (why) throw new Error(`${why}\nCall log: …`)
    },
  }
  return { log, page, target }
}

describe("hovers", () => {
  it("waits for the frame the switches owe before the first hover, outside the hover's timeout", async () => {
    const { log, page, target } = recorded()
    const failed = await hovers(
      page as unknown as Parameters<typeof hovers>[0],
      target as unknown as Parameters<typeof hovers>[1]
    )
    expect(failed).toBeUndefined()
    expect(log[0]).toBe("frames")
    expect(log.slice(1)).toEqual(
      Array.from({ length: 10 }, () => ["hover", "move 0,0"]).flat()
    )
  })

  it("still hovers ten times after one fails, and says why the first did", async () => {
    const { log, page, target } = recorded((hover) =>
      hover === 2 || hover === 5
        ? `locator.hover: Timeout 5000ms exceeded (hover ${hover})`
        : undefined
    )
    const failed = await hovers(
      page as unknown as Parameters<typeof hovers>[0],
      target as unknown as Parameters<typeof hovers>[1]
    )
    expect(failed).toBe("locator.hover: Timeout 5000ms exceeded (hover 2)")
    expect(log.filter((entry) => entry === "hover")).toHaveLength(10)
  })
})

describe("nextFrames", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("resolves after two frames, the owed one and the next", async () => {
    const queued: FrameRequestCallback[] = []
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      queued.push(callback)
      return queued.length
    })
    let done = false
    const waiting = nextFrames().then(() => (done = true))
    queued.shift()!(0)
    await Promise.resolve()
    expect(done).toBe(false)
    queued.shift()!(16)
    await waiting
    expect(done).toBe(true)
    expect(queued).toEqual([])
  })
})
