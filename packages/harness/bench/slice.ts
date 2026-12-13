/**
 * Tiers A and B: what each implementation's build costs, and what it ships.
 *
 *   bun bench/slice.ts kirana=<repository> stylex=<repository> tailwind=<repository> \
 *     --apps web,blocks,examples [--rounds 10] [--warmup 1] [--json out.json]
 *
 * Each label names a repository checkout, and every listed app under its `apps/` is measured.
 * Only apps every implementation has may be measured (fairness rule 9): the script fails when one
 * is missing, rather than comparing a corpus against a smaller one.
 *
 * Every build is cold: the app's build folder and its Vite cache are removed first. Builds are
 * interleaved, so one round builds each implementation's app in turn before the next round, and
 * a machine that warms up or slows down does it to all of them. Warm-up rounds are run and
 * discarded. Every round's numbers are kept: the build's wall time, and, for every client asset
 * of the type, the CSS and JavaScript raw, gzip -9 and brotli 11 (each file compressed on its own,
 * as a browser receives it), and the stylesheet's rule and declaration counts.
 *
 * A build's output goes to a log file, overwritten by the next build, and a build that fails stops
 * the measure with the end of that output in its error: Vite prints errors only (`--logLevel
 * error`), so its size report, which compresses every asset, is never part of the time.
 */
import { spawnSync } from "node:child_process"
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { brotliCompressSync, constants, gzipSync } from "node:zlib"

import { countCss } from "../src/css-count.ts"
import { variant } from "../src/targets.ts"

export const BUILD_METRICS = {
  build: "ms",
  cssRaw: "bytes",
  cssGzip: "bytes",
  cssBrotli: "bytes",
  jsRaw: "bytes",
  jsGzip: "bytes",
  totalGzip: "bytes",
  rules: "count",
  declarations: "count",
} as const

export type BuildMetric = keyof typeof BUILD_METRICS

/** Every round's value of every metric, for one implementation's app. */
export type BuildSamples = Record<BuildMetric, number[]>

/** app → label → samples. */
export type BuildResults = Record<string, Record<string, BuildSamples>>

/** Every client asset of the extension, anywhere under the build's `client` folder. */
function assets(directory: string, extension: string): Buffer[] {
  return readdirSync(path.join(directory, "client"), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name)))
}

const sum = (files: Buffer[], size: (file: Buffer) => number) =>
  files.reduce((total, file) => total + size(file), 0)
const gzip = (file: Buffer) => gzipSync(file, { level: 9 }).length
const brotli = (file: Buffer) =>
  brotliCompressSync(file, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).length

/**
 * Why a build failed, in words a log can be read by: how it ended, then the end of what it
 * printed.
 */
export function buildFailure(
  { label, directory }: { label: string; directory: string },
  {
    status,
    signal,
    error,
    output,
  }: {
    status: number | null
    signal?: string | null
    error?: Error
    output: string
  }
): string {
  const how = error
    ? error.message
    : status === null
      ? `stopped by ${signal ?? "a signal"}`
      : `exit ${status}`
  const printed = output.trim()
  return `${label}: the build failed in ${directory} (${how})${printed ? `\n${printed.slice(-4000)}` : ""}`
}

/** One cold build of an app, and what it shipped. `log` takes the build's output. */
function buildOnce(label: string, directory: string, log: string) {
  const { env, dist } = variant(label)
  rmSync(path.join(directory, dist), { recursive: true, force: true })
  rmSync(path.join(directory, "node_modules/.vite"), {
    recursive: true,
    force: true,
  })
  const file = openSync(log, "w")
  const started = performance.now()
  // `--silent` keeps Bun from echoing the script, so the log names each build instead.
  const result = spawnSync(
    "bun",
    ["run", "--silent", "build", "--logLevel", "error"],
    {
      cwd: directory,
      env: { ...process.env, ...env },
      stdio: ["ignore", file, file],
    }
  )
  const build = performance.now() - started
  closeSync(file)
  if (result.status !== 0)
    throw new Error(
      buildFailure(
        { label, directory },
        { ...result, output: readFileSync(log, "utf8") }
      )
    )
  const css = assets(path.join(directory, dist), ".css")
  const js = assets(path.join(directory, dist), ".js")
  const counts = css
    .map((file) => countCss(file.toString("utf8")))
    .reduce(
      (total, count) => ({
        rules: total.rules + count.rules,
        declarations: total.declarations + count.declarations,
      }),
      { rules: 0, declarations: 0 }
    )
  const cssGzip = sum(css, gzip)
  const jsGzip = sum(js, gzip)
  return {
    build,
    cssRaw: sum(css, (file) => file.length),
    cssGzip,
    cssBrotli: sum(css, brotli),
    jsRaw: sum(js, (file) => file.length),
    jsGzip,
    totalGzip: cssGzip + jsGzip,
    ...counts,
  }
}

const empty = (): BuildSamples =>
  Object.fromEntries(
    Object.keys(BUILD_METRICS).map((metric) => [metric, []])
  ) as unknown as BuildSamples

export function measureBuilds({
  labels,
  apps,
  rounds,
  warmup = 1,
  log = console.error,
}: {
  labels: readonly (readonly [string, string])[]
  apps: readonly string[]
  rounds: number
  warmup?: number
  log?: (line: string) => void
}): BuildResults {
  for (const app of apps) {
    const missing = labels
      .filter(([, root]) => !existsSync(path.join(root, "apps", app)))
      .map(([label]) => label)
    if (missing.length > 0)
      throw new Error(
        `apps/${app} is missing from: ${missing.join(", ")}. ` +
          "Every implementation must have the app, or the comparison is not like for like."
      )
  }
  const output = path.join(
    mkdtempSync(path.join(tmpdir(), "kirana-lab-build-")),
    "build.log"
  )
  const results: BuildResults = Object.fromEntries(
    apps.map((app) => [
      app,
      Object.fromEntries(labels.map(([label]) => [label, empty()])),
    ])
  )
  for (let round = -warmup; round < rounds; round++) {
    log(
      round < 0
        ? `warm-up ${round + warmup + 1}`
        : `round ${round + 1} of ${rounds}`
    )
    for (const app of apps) {
      for (const [label, root] of labels) {
        const measured = buildOnce(label, path.join(root, "apps", app), output)
        log(`  ${label} ${app}: ${(measured.build / 1000).toFixed(2)} s`)
        if (round < 0) continue
        for (const [metric, value] of Object.entries(measured))
          results[app]![label]![metric as BuildMetric].push(value)
      }
    }
  }
  return results
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const value = (name: string) => {
    const index = args.indexOf(`--${name}`)
    return index >= 0 ? args[index + 1] : undefined
  }
  const labels = args
    .filter(
      (arg, index) => arg.includes("=") && !args[index - 1]?.startsWith("--")
    )
    .map((arg) => arg.split("=", 2) as [string, string])
  const results = measureBuilds({
    labels,
    apps: (value("apps") ?? "web,blocks,examples").split(","),
    rounds: Number(value("rounds") ?? 10),
    warmup: Number(value("warmup") ?? 1),
  })
  const out = value("json")
  if (out) writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`)
  else console.log(JSON.stringify(results, null, 2))
}
