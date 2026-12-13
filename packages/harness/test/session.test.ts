import { describe, expect, it } from "vite-plus/test"

import {
  PART_NAMES,
  partList,
  partsToRun,
  MAY_GO_WITHOUT,
} from "../src/parts.ts"
import { plan } from "../src/plan.ts"
import { resolveVersion, settle } from "../src/session.ts"

/** npm as it stood: `latest` at 0.4.7, and 0.4.6 before it. */
const npm = (spec: string) =>
  ({
    "@kirana-style/core@latest": "0.4.7\n",
    "@kirana-style/core@0.4.7": "0.4.7\n",
    "@kirana-style/core@0.4.6": "0.4.6\n",
  })[spec]

describe("resolveVersion", () => {
  it("reads npm's latest once, so every part installs that release", () => {
    const asked: string[] = []
    const view = (spec: string) => {
      asked.push(spec)
      return npm(spec)
    }
    expect(resolveVersion("latest", view)).toBe("0.4.7")
    expect(resolveVersion("", view)).toBe("0.4.7")
    expect(asked).toEqual([
      "@kirana-style/core@latest",
      "@kirana-style/core@latest",
    ])
  })

  it("keeps a version npm has, and refuses one it has not before anything is prepared", () => {
    expect(resolveVersion("0.4.6", npm)).toBe("0.4.6")
    expect(() => resolveVersion("0.4.99", npm)).toThrow(
      "npm has no @kirana-style/core@0.4.99"
    )
    expect(() => resolveVersion("next week", npm)).toThrow(
      "not a version or `latest`: next week"
    )
    expect(() => resolveVersion("latest", () => "a page of html")).toThrow(
      'npm answered "a page of html"'
    )
  })
})

describe("the parts of a session", () => {
  it("runs every part when none is named, and the ones named, in the workflow's order", () => {
    expect(partsToRun("")).toEqual(PART_NAMES)
    expect(PART_NAMES).toEqual([
      "bench",
      "runtime",
      "large-dom",
      "scale-curve",
      "curve-conformance",
      "previous",
      "conformance",
    ])
    expect(partsToRun(" large-dom,runtime ")).toEqual(["runtime", "large-dom"])
  })

  it("stops on a name it does not know, rather than leaving a part out without a word", () => {
    expect(() => partsToRun("bench,scale")).toThrow(
      'parts: "scale" is not one of bench, runtime, large-dom'
    )
  })

  it("publishes without the large-dom table or the scale curve only, and only when named", () => {
    expect(MAY_GO_WITHOUT).toEqual(["large-dom", "scale-curve"])
    expect(partList("", MAY_GO_WITHOUT, "publish-without")).toEqual([])
    expect(() =>
      partList("runtime", MAY_GO_WITHOUT, "publish-without")
    ).toThrow('publish-without: "runtime" is not one of large-dom, scale-curve')
  })

  it("settles the release, the parts and what may be missing in one place", () => {
    expect(
      settle(
        { version: "latest", parts: "runtime", publishWithout: "scale-curve" },
        npm
      )
    ).toEqual({
      version: "0.4.7",
      parts: ["runtime"],
      publishWithout: ["scale-curve"],
    })
  })
})

describe("plan", () => {
  const flags =
    (...names: string[]) =>
    (name: string) =>
      names.includes(name)
  const options = { apps: ["web", "blocks", "examples"], runtimeApp: "web" }

  it("runs every phase in a whole session, and leaves out what is named", () => {
    expect(plan(flags(), options)).toEqual({
      apps: ["web", "blocks", "examples"],
      builds: "measure",
      conformance: true,
      runtime: true,
      largeDom: "measure",
      scaleCurve: "measure",
      editor: true,
    })
    // CI's bench part: the builds and the editor.
    expect(
      plan(
        flags("no-runtime", "no-large-dom", "no-scale-curve", "no-conformance"),
        options
      )
    ).toMatchObject({
      apps: ["web", "blocks", "examples"],
      builds: "measure",
      conformance: false,
      runtime: false,
      largeDom: false,
      scaleCurve: false,
      editor: true,
    })
  })

  it("builds the runtime app once for the browser part, and measures no build", () => {
    expect(plan(flags("only-runtime", "no-conformance"), options)).toEqual({
      part: "runtime",
      apps: ["web"],
      builds: "once",
      conformance: false,
      runtime: true,
      largeDom: false,
      scaleCurve: false,
      editor: false,
    })
  })

  it("drives the large-dom table alone in its part", () => {
    expect(plan(flags("only-large-dom", "no-conformance"), options)).toEqual({
      part: "largeDom",
      apps: [],
      builds: "measure",
      conformance: false,
      runtime: false,
      largeDom: "measure",
      scaleCurve: false,
      editor: false,
    })
  })

  it("splits the scale curve's measures from its conformance", () => {
    expect(
      plan(flags("only-scale-curve", "no-conformance"), options)
    ).toMatchObject({
      part: "scaleCurve",
      apps: [],
      conformance: false,
      scaleCurve: "measure",
    })
    // Checking is all the curve's conformance part does, whatever the flags say.
    expect(
      plan(flags("only-curve-conformance", "no-conformance"), options)
    ).toMatchObject({
      part: "curveConformance",
      apps: [],
      conformance: true,
      scaleCurve: "check",
      runtime: false,
      editor: false,
    })
  })

  it("keeps the previous release and conformance as they were", () => {
    expect(plan(flags("only-previous"), options)).toMatchObject({
      part: "previous",
      apps: ["web", "blocks", "examples"],
      builds: "measure",
      conformance: false,
      largeDom: false,
    })
    expect(plan(flags("only-conformance"), options)).toMatchObject({
      part: "conformance",
      apps: ["web", "blocks", "examples"],
      builds: "once",
      conformance: true,
      largeDom: "once",
      runtime: false,
    })
  })

  it("refuses two parts in one run", () => {
    expect(() =>
      plan(flags("only-runtime", "only-large-dom"), options)
    ).toThrow(
      "run.ts measures one part at a time: --only-runtime and --only-large-dom"
    )
  })
})
