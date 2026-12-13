/**
 * Runs the conformance comparisons for one app: the Kirana build against the StyleX port and against
 * the Tailwind original, and the StyleX port compiled by SWC against the same port compiled by Babel
 * (packages/harness/conformance/README.md). With `--naming kirana-dense` or `--naming kirana-hashed`,
 * also the Kirana build with that naming against the default one (`src/targets.ts`), on ports
 * 3020–3024 (`KIRANA_NAMING_URL`).
 *
 *   bun conformance/run.ts [--app web|blocks|examples|large-dom|scale-curve] [--serve] [--shard 1/3] [--states] [--motion]
 *                          [--naming kirana-dense|kirana-hashed]
 *
 * Every app has fixed ports; `KIRANA_URL`, `STYLEX_URL`, `STYLEX_SWC_URL` and `TAILWIND_URL`
 * override them:
 *
 *   app       Kirana  StyleX  Tailwind  StyleX (SWC)
 *   web       3000    3301    3302      3303
 *   blocks    3001    3311    3312      3313
 *   examples  3002    3321    3322      3323
 *   large-dom 3003    3331    3332      3333
 *   scale-curve 3004  3341    3342      3343
 *
 * `--serve` starts `vite preview` for every build first (four, five with `--naming`) and stops them
 * at the end, or on SIGTERM, which a session sends a run that outlives its time limit
 * (`src/check-conformance.ts`): the comparison running then is stopped too, so nothing it started
 * keeps the machine busy while the session measures. The baseline checkouts are `STYLEX_DIR`, `STYLEX_SWC_DIR` and `TAILWIND_DIR`, by
 * default `baselines/stylex`, `baselines/stylex-swc` and `baselines/tailwind` in this repository;
 * every build must already exist (`dist/`).
 *
 * `web` compares its one page, large-dom its table at 40 rows, and scale-curve the components
 * `scripts/scale-curve.ts` last wrote; `blocks` and `examples` crawl every
 * route unless `--paths` names some.
 * `--states` compares interactive states on those routes instead of pages at rest.
 * The StyleX comparison treats a difference where Kirana matches the Tailwind original as a
 * correction, and the Tailwind comparison treats one the StyleX port shares as inherited. The SWC
 * comparison has no arbiter: both compile the same sources, so any difference is the compiler's;
 * nor has the naming one, whose builds differ only in their class names.
 */
import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import path from "node:path"

import { servePreviews, stopPreviews } from "../src/preview.ts"
import { VARIANTS } from "../src/targets.ts"
import type { Naming } from "../src/targets.ts"

const APPS = {
  web: 0,
  blocks: 1,
  examples: 2,
  "large-dom": 3,
  "scale-curve": 4,
} as const

/**
 * The page each app compares when no `--paths` is given: `web` and scale-curve have one page,
 * and large-dom is compared at a few rows, since its rows differ only in data; `blocks` and
 * `examples` crawl.
 */
const PAGES: Partial<Record<App, string>> = {
  web: "/",
  "large-dom": "/?rows=40",
  "scale-curve": "/",
}
type App = keyof typeof APPS

const args = process.argv.slice(2)
const option = (name: string) => {
  const index = args.indexOf(`--${name}`)
  return index < 0 ? undefined : args[index + 1]
}
const app = (option("app") ?? "web") as App
if (!(app in APPS)) {
  console.error(`--app must be one of ${Object.keys(APPS).join(", ")}`)
  process.exit(2)
}
const offset = APPS[app]
const repository = path.resolve(import.meta.dirname, "../../..")
const namingAt = args.indexOf("--naming")
const naming = (namingAt < 0 ? undefined : args[namingAt + 1]) as
  | Naming
  | undefined
if (naming !== undefined && !(naming in VARIANTS)) {
  console.error("--naming must be kirana-dense or kirana-hashed")
  process.exit(2)
}
type Build = {
  url: string
  directory: string
  dist?: string
  env?: Record<string, string>
}
const builds: Record<string, Build> = {
  kirana: {
    url: process.env.KIRANA_URL ?? `http://localhost:${3000 + offset}`,
    directory: path.join(repository, "apps", app),
  },
  stylex: {
    url: process.env.STYLEX_URL ?? `http://localhost:${3301 + 10 * offset}`,
    directory: path.join(
      path.resolve(repository, process.env.STYLEX_DIR ?? "baselines/stylex"),
      "apps",
      app
    ),
  },
  "stylex-swc": {
    url: process.env.STYLEX_SWC_URL ?? `http://localhost:${3303 + 10 * offset}`,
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
    url: process.env.TAILWIND_URL ?? `http://localhost:${3302 + 10 * offset}`,
    directory: path.join(
      path.resolve(
        repository,
        process.env.TAILWIND_DIR ?? "baselines/tailwind"
      ),
      "apps",
      app
    ),
  },
  ...(naming
    ? {
        [naming]: {
          url:
            process.env.KIRANA_NAMING_URL ??
            `http://localhost:${3020 + offset}`,
          directory: path.join(repository, "apps", app),
          ...VARIANTS[naming],
        },
      }
    : {}),
}

// Options this script consumes; everything else goes to compare.ts.
const own = new Set(["--app", "--serve", "--naming"])
const passed = args.filter(
  (arg, index) =>
    !own.has(arg) &&
    args[index - 1] !== "--app" &&
    args[index - 1] !== "--naming"
)

/** A server that does not come up ends the run as a wrong invocation does, with its output. */
async function serve() {
  try {
    return await servePreviews(
      Object.entries(builds).map(([name, build]) => ({ name, ...build })),
      // Known before they answer, so a SIGTERM while they start stops them too.
      { started: (server) => servers.push(server) }
    )
  } catch (error) {
    console.error((error as Error).message)
    process.exit(2)
  }
}

/** The comparison running now, stopped with the servers on SIGTERM. */
let comparing: ChildProcess | undefined
let servers: ChildProcess[] = []
process.once("SIGTERM", () => {
  comparing?.kill("SIGTERM")
  stopPreviews(servers)
  console.error(`conformance: ${app} stopped by SIGTERM`)
  process.exit(143)
})

/** One `compare.ts` run; its exit status. Awaited, so a SIGTERM is handled while it runs. */
const compare = (argv: string[]) =>
  new Promise<number | null>((resolve) => {
    comparing = spawn(process.execPath, argv, { stdio: "inherit" })
    comparing.once("error", (error) => {
      console.error(error.message)
      resolve(null)
    })
    comparing.once("exit", (code) => resolve(code))
  })

let failed = false
try {
  servers = args.includes("--serve") ? await serve() : []
  for (const [label, actual, expected, arbiter] of [
    [
      "stylex",
      builds.kirana!.url,
      builds.stylex!.url,
      ["--original", builds.tailwind!.url],
    ],
    [
      "tailwind",
      builds.kirana!.url,
      builds.tailwind!.url,
      ["--port-of", builds.stylex!.url],
    ],
    ["stylex-swc", builds["stylex-swc"]!.url, builds.stylex!.url, []],
    ...(naming
      ? ([[naming, builds[naming]!.url, builds.kirana!.url, []]] as const)
      : []),
  ] as const) {
    const shard = option("shard")?.replace("/", "-of-")
    const suffix = args.includes("--states") ? "-states" : ""
    const status = await compare([
      path.join(import.meta.dirname, "compare.ts"),
      "--actual",
      actual,
      "--expected",
      expected,
      "--label",
      label,
      "--out",
      path.join(
        import.meta.dirname,
        "output",
        `${app}-${label}${suffix}${shard ? `-${shard}` : ""}.json`
      ),
      ...(args.includes("--paths")
        ? []
        : PAGES[app]
          ? ["--paths", PAGES[app]]
          : ["--crawl"]),
      ...arbiter,
      ...passed,
    ])
    failed ||= status !== 0
    // States compare against the StyleX port only.
    if (args.includes("--states")) break
  }
} finally {
  stopPreviews(servers)
}
process.exitCode = failed ? 1 : 0
