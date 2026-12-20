/**
 * KRN-PERF-006: what the stylesheet costs the browser, not the build.
 *
 *   bun bench/runtime.ts [--app web] [--route /] [--serve]
 *                        [--rounds 20] [--throttle 4,6] [--elements 6000] [--json out.json]
 *                        [--naming kirana-dense|kirana-hashed] [--also label=/path/to/app]
 *
 * `measureRuntime` does the same from another script (`src/run.ts`), returning every run's numbers.
 *
 * Build size and build time say nothing about the work a page does at runtime. A stylesheet of
 * atoms asks the browser to match more selectors per element than a stylesheet of composed classes;
 * `:where()` and relation selectors ask for more still. This measures whether that shows up where a
 * person would feel it.
 *
 * The same route is opened in the Kirana, StyleX (Babel and SWC) and Tailwind builds — the same
 * markup, by construction, because conformance proves it — and each one is:
 *
 * 1. loaded, then grown until the page holds at least `--elements` elements, by cloning the main
 *    content. Every build is cloned the same way, so the DOMs stay comparable;
 * 2. measured through the DevTools protocol, which reports the recalculation time the renderer
 *    itself spent, rather than anything this script times from outside;
 * 3. driven through two kinds of invalidation, reported separately because they are not the same
 *    question: a colour-scheme switch on the root, which re-resolves every token and every
 *    `light-dark()` on the page, and a hover, which touches one element and whatever declares a
 *    relation to it. Lumping them together lets the heavier one hide the other.
 *
 * The CPU is throttled (4× and 6×) because a fast desktop hides exactly the differences this is
 * looking for. Rounds are interleaved across builds so that a machine that warms up or throttles
 * does it to all of them.
 *
 * A hover that fails leaves its run without a hover: that run's hover, hover recalculations and
 * layout (which spans the hovers) are recorded as missing, with why (`missing`), never as the 0 or
 * the short time a hover that did not happen would read as.
 */
import type { ChildProcess } from "node:child_process"
import { writeFileSync } from "node:fs"
import path from "node:path"

import { chromium } from "playwright"
import type { Browser, CDPSession, Locator, Page } from "playwright"

import { servePreviews, stopPreviews } from "../src/preview.ts"
import { VARIANTS } from "../src/targets.ts"
import type { Naming } from "../src/targets.ts"

const repository = path.resolve(
  new URL("..", import.meta.url).pathname,
  "../.."
)

export type RuntimeOptions = {
  app?: string
  route?: string
  rounds?: number
  elements?: number
  throttles?: number[]
  serve?: boolean
  /**
   * Also measure the Kirana app built with the naming its release does not use by default:
   * `kirana-dense` or `kirana-hashed` (`src/targets.ts`).
   */
  naming?: Naming
  /**
   * Extra builds to measure beside the four, as `label=/path/to/app`.
   *
   * A hypothesis about why one build is slower is only answered by measuring both in the *same*
   * interleaved run: absolute times move with whatever else the machine is doing, so two runs
   * cannot be compared, only the ratios within one. Point this at a copy of an app with one thing
   * changed.
   */
  also?: string[]
}

type Build = {
  url: string
  directory: string
  /** The build folder and the environment `vite preview` needs for a variant (`src/targets.ts`). */
  dist?: string
  env?: Record<string, string>
}

function buildsFor(app: string, also: readonly string[], naming?: Naming) {
  const extra = also.map((value, index) => {
    const split = value.indexOf("=")
    if (split < 0)
      throw new Error(
        `--also wants label=directory, got ${JSON.stringify(value)}`
      )
    return [
      value.slice(0, split),
      {
        url: `http://localhost:${3405 + index}`,
        directory: path.resolve(repository, value.slice(split + 1)),
      },
    ] as const
  })
  return {
    kirana: {
      url: "http://localhost:3401",
      directory: path.join(repository, "apps", app),
    },
    ...(naming
      ? {
          [naming]: {
            url: "http://localhost:3410",
            directory: path.join(repository, "apps", app),
            ...VARIANTS[naming],
          },
        }
      : {}),
    stylex: {
      url: "http://localhost:3402",
      directory: path.join(
        path.resolve(repository, process.env.STYLEX_DIR ?? "baselines/stylex"),
        "apps",
        app
      ),
    },
    "stylex-swc": {
      url: "http://localhost:3404",
      directory: path.join(
        path.resolve(
          repository,
          process.env.STYLEX_SWC_DIR ?? "baselines/stylex-swc"
        ),
        "apps",
        app
      ),
    },
    tailwind: {
      url: "http://localhost:3403",
      directory: path.join(
        path.resolve(
          repository,
          process.env.TAILWIND_DIR ?? "baselines/tailwind"
        ),
        "apps",
        app
      ),
    },
    ...Object.fromEntries(extra),
  } as Record<string, Build>
}

/** Cumulative renderer counters, so a difference is the work one operation caused. */
async function metrics(session: CDPSession) {
  const { metrics: list } = await session.send("Performance.getMetrics")
  const read = (name: string) =>
    list.find((metric) => metric.name === name)?.value ?? 0
  return {
    recalcDuration: read("RecalcStyleDuration") * 1000,
    recalcCount: read("RecalcStyleCount"),
    layoutDuration: read("LayoutDuration") * 1000,
  }
}

/** Grows the page by cloning its main content until it holds `target` elements. */
async function grow(page: Page, target: number): Promise<number> {
  return page.evaluate((wanted) => {
    const count = () => document.querySelectorAll("*").length
    const host =
      document.querySelector("main") ??
      document.querySelector("[data-slot='sidebar-inset']") ??
      document.body
    const seed = host.cloneNode(true) as HTMLElement
    let guard = 0
    while (count() < wanted && guard++ < 200) {
      host.append(seed.cloneNode(true))
    }
    return count()
  }, target)
}

export type Sample = {
  /** Switching colour scheme: every token and every `light-dark()` on the page re-resolves. */
  scheme: number
  schemeRecalcs: number
  /** A hover: one element, and whatever declares a relation to it. */
  state: number
  stateRecalcs: number
  layout: number
  frames: number[]
  /** Why a hover failed, when one did: the hover numbers and the layout are then not this run's. */
  hoverFailed?: string
}

/** What switching to dark mode does to the root element, in this build's own terms. */
type ModeSwitch = { light: Root; dark: Root }
type Root = {
  className: string
  scheme: string
  attributes: [string, string][]
}

const readRoot = (page: Page) =>
  page.evaluate(() => {
    const root = document.documentElement
    return {
      className: root.className,
      scheme: root.style.colorScheme,
      attributes: [...root.attributes]
        .filter((attribute) => attribute.name.startsWith("data-"))
        .map(
          (attribute) => [attribute.name, attribute.value] as [string, string]
        ),
    }
  })

/**
 * Drives the page's own colour-scheme control and records what it changed.
 *
 * Each build switches modes its own way — a marker class, a data attribute, `color-scheme` — so the
 * benchmark cannot toggle one thing and call it fair. It clicks the control every build has, reads
 * the difference, and replays exactly that.
 */
async function learnModeSwitch(page: Page): Promise<ModeSwitch> {
  const group = page.locator('[aria-label="Colour scheme"]')
  const light = await readRoot(page)
  const items = group.locator("button, [role='radio'], [role='button']")
  const count = await items.count()
  for (let index = 0; index < count; index++) {
    await items
      .nth(index)
      .click({ force: true, timeout: 5000 })
      .catch(() => {})
    await page.waitForTimeout(80)
    const now = await readRoot(page)
    if (now.className !== light.className || now.scheme !== light.scheme) {
      return { light, dark: now }
    }
  }
  throw new Error(
    "the colour-scheme control changed nothing on the root element"
  )
}

/** Applies one of the two recorded roots, in the page. */
const APPLY = (root: Root) => {
  const element = document.documentElement
  element.className = root.className
  element.style.colorScheme = root.scheme
  for (const [name, value] of root.attributes) element.setAttribute(name, value)
}

/** Resolves once the page has drawn two frames: the one it owes, then the next. */
export const nextFrames = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  )

/**
 * Ten hovers of one element, each followed by moving away, and why the first that failed did.
 *
 * The colour-scheme switches before them leave the page owing a frame, which the first hover used
 * to wait for inside its own 5 s: Tailwind's took 3.3 s at 6× on a developer machine, and on a
 * slower runner every first hover of the 6× rounds timed out. The frame is waited for here, inside
 * the hover's window and outside its timeout, so the window counts what it did before (whatever
 * the frame recalculates was the first hover's then too) and a slow machine no longer fails it.
 */
export async function hovers(
  page: Pick<Page, "evaluate" | "mouse">,
  target: Pick<Locator, "hover">
): Promise<string | undefined> {
  await page.evaluate(nextFrames)
  let failed: string | undefined
  for (let i = 0; i < 10; i++) {
    await target
      .hover({ force: true, timeout: 5000 })
      .catch((error: Error) => (failed ??= error.message.split("\n")[0]))
    await page.mouse.move(0, 0)
  }
  return failed
}

/**
 * One measurement pass: three invalidations, then frame times across a burst.
 *
 * The operations are chosen for what they invalidate. A colour-scheme switch touches every element
 * that reads a token; a class on one subtree touches that subtree; a hover touches one element and
 * whatever declares a relation to it.
 */
async function measure(
  page: Page,
  session: CDPSession,
  modes: ModeSwitch
): Promise<Sample> {
  const start = await metrics(session)
  await page.evaluate(
    ({ roots, apply }) => {
      const run = new Function("root", `(${apply})(root)`) as (
        root: unknown
      ) => void
      for (let i = 0; i < 10; i++) {
        run(i % 2 ? roots.dark : roots.light)
        // Reading a height forces the layout the switch costs; the value is not wanted.
        // oxlint-disable-next-line typescript/no-meaningless-void-operator
        void document.documentElement.offsetHeight
      }
    },
    { roots: modes, apply: APPLY.toString() }
  )
  const switched = await metrics(session)
  const hoverFailed = await hovers(
    page,
    page.locator("button, a, [data-slot]").first()
  )
  const hovered = await metrics(session)

  // Frame times across a burst of the same work, sampled in the page.
  const frames = await page.evaluate(
    async ({ roots, apply }) => {
      const run = new Function("root", `(${apply})(root)`) as (
        root: unknown
      ) => void
      const samples: number[] = []
      let last = performance.now()
      await new Promise<void>((resolve) => {
        let ticks = 0
        const step = () => {
          const now = performance.now()
          samples.push(now - last)
          last = now
          run(ticks % 2 ? roots.dark : roots.light)
          if (++ticks < 40) requestAnimationFrame(step)
          else resolve()
        }
        requestAnimationFrame(step)
      })
      return samples.slice(1)
    },
    { roots: modes, apply: APPLY.toString() }
  )

  return {
    scheme: switched.recalcDuration - start.recalcDuration,
    schemeRecalcs: switched.recalcCount - start.recalcCount,
    state: hovered.recalcDuration - switched.recalcDuration,
    stateRecalcs: hovered.recalcCount - switched.recalcCount,
    layout: hovered.layoutDuration - start.layoutDuration,
    frames,
    ...(hoverFailed ? { hoverFailed } : {}),
  }
}

/** Every run's numbers for one build at one throttling rate. */
export type RuntimeSamples = {
  scheme: number[]
  schemeRecalcs: number[]
  hover: number[]
  hoverRecalcs: number[]
  layout: number[]
  /** Each run's p95 frame time across its burst. */
  framesP95: number[]
}

/** The runs of one build that gave no sample of a measure, each "round 3: why". */
export type RuntimeMissing = Partial<Record<keyof RuntimeSamples, string[]>>

export type RuntimeResults = {
  app: string
  route: string
  chrome: string
  /** Elements on the grown page, per build. */
  elements: Record<string, number>
  /** throttling rate → build → samples. */
  samples: Record<number, Record<string, RuntimeSamples>>
  /** throttling rate → build → the runs left out of `samples`, with why. */
  missing: Record<number, Record<string, RuntimeMissing>>
}

const p95 = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b)
  return (
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
  )
}

/** The measures a failed hover leaves without this run's number. */
const HOVERED = ["hover", "hoverRecalcs", "layout"] as const

/**
 * Adds one run's numbers to a build's samples. A run whose hover failed adds no hover numbers and
 * no layout, and says why in `missing`: a hover that did not happen must not read as a cheap one.
 */
export function record(
  into: RuntimeSamples,
  missing: RuntimeMissing,
  sample: Sample,
  round: number
) {
  into.scheme.push(sample.scheme)
  into.schemeRecalcs.push(sample.schemeRecalcs)
  into.framesP95.push(p95(sample.frames))
  if (sample.hoverFailed !== undefined) {
    for (const metric of HOVERED)
      (missing[metric] ??= []).push(
        `round ${round + 1}: the hover failed (${sample.hoverFailed})`
      )
    return
  }
  into.hover.push(sample.state)
  into.hoverRecalcs.push(sample.stateRecalcs)
  into.layout.push(sample.layout)
}

export async function measureRuntime({
  app = "web",
  route = "/",
  rounds = 20,
  elements = 6000,
  throttles = [4, 6],
  serve: start = false,
  also = [],
  naming,
}: RuntimeOptions = {}): Promise<RuntimeResults> {
  const builds = buildsFor(app, also, naming)
  const samples: Record<number, Record<string, RuntimeSamples>> = {}
  const missing: Record<number, Record<string, RuntimeMissing>> = {}
  const domSize: Record<string, number> = {}
  // Started inside the `try`, so a browser that does not launch still stops the servers.
  let servers: ChildProcess[] = []
  let browser: Browser | undefined
  try {
    if (start)
      servers = await servePreviews(
        Object.entries(builds).map(([name, build]) => ({ name, ...build }))
      )
    browser = await chromium.launch({
      channel: process.env.KIRANA_CHROME_CHANNEL ?? "chrome",
    })
    for (const rate of throttles) {
      samples[rate] = Object.fromEntries(
        Object.keys(builds).map((name) => [
          name,
          {
            scheme: [],
            schemeRecalcs: [],
            hover: [],
            hoverRecalcs: [],
            layout: [],
            framesP95: [],
          },
        ])
      )
      missing[rate] = Object.fromEntries(
        Object.keys(builds).map((name) => [name, {}])
      )
      for (let round = 0; round < rounds; round++) {
        // Interleaved: one run of each build before the next run of any.
        for (const name of Object.keys(builds)) {
          const page = await browser.newPage({
            viewport: { width: 1400, height: 900 },
          })
          const session = await page.context().newCDPSession(page)
          await session.send("Performance.enable")
          await page.goto(`${builds[name]!.url}${route}`, {
            waitUntil: "networkidle",
          })
          const modes = await learnModeSwitch(page)
          domSize[name] = await grow(page, elements)
          await session.send("Emulation.setCPUThrottlingRate", { rate })
          await page.waitForTimeout(300)
          const sample = await measure(page, session, modes)
          record(samples[rate]![name]!, missing[rate]![name]!, sample, round)
          await session.send("Emulation.setCPUThrottlingRate", { rate: 1 })
          await page.close()
        }
      }
    }
    return {
      app,
      route,
      chrome: browser.version(),
      elements: domSize,
      samples,
      missing,
    }
  } finally {
    await browser?.close()
    stopPreviews(servers)
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const option = (name: string, fallback: string) => {
    const index = args.indexOf(`--${name}`)
    return index < 0 ? fallback : (args[index + 1] ?? fallback)
  }
  const results = await measureRuntime({
    app: option("app", "web"),
    route: option("route", "/"),
    rounds: Number(option("rounds", "20")),
    elements: Number(option("elements", "6000")),
    throttles: option("throttle", "4,6").split(",").map(Number),
    serve: args.includes("--serve"),
    naming: (option("naming", "") || undefined) as Naming | undefined,
    also: args
      .map((argument, index) =>
        argument === "--also" ? args[index + 1] : undefined
      )
      .filter((value): value is string => value !== undefined),
  })
  const out = option("json", "")
  const text = `${JSON.stringify(results, null, 2)}\n`
  if (out) writeFileSync(out, text)
  else console.log(text)
}
