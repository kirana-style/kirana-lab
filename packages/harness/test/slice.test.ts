import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { measureBuilds, overApps } from "../bench/slice.ts"

/** A repository with one app whose `build` script is `script`. */
function repository(script: string) {
  const root = mkdtempSync(path.join(tmpdir(), "kirana-lab-slice-"))
  const app = path.join(root, "apps", "web")
  mkdirSync(app, { recursive: true })
  writeFileSync(
    path.join(app, "package.json"),
    JSON.stringify({ name: "web", private: true, scripts: { build: script } })
  )
  return root
}

describe("measureBuilds", () => {
  it("stops on a failed build with what the build printed, on either stream", () => {
    const root = repository(
      "sh -c \"echo 'printed on stdout'; echo 'error during build: a plugin threw' >&2; exit 3\" sh"
    )
    expect(() =>
      measureBuilds({
        labels: [["kirana", root]],
        apps: ["web"],
        rounds: 1,
        warmup: 0,
        log: () => {},
      })
    ).toThrow(
      /kirana: the build failed in .*apps\/web \(exit 3\)\nprinted on stdout\nerror during build: a plugin threw/
    )
  })

  it("asks Vite for its errors, not for nothing", () => {
    // `bun run build` appends its arguments to the script: here, a shell's own.
    const root = repository("sh -c 'echo \"args: $*\"; exit 1' sh")
    expect(() =>
      measureBuilds({
        labels: [["kirana", root]],
        apps: ["web"],
        rounds: 1,
        warmup: 0,
        log: () => {},
      })
    ).toThrow("args: --logLevel error")
  })

  it("records a build's peak memory and CPU time under Bun, its grandchildren's included", () => {
    // The build script starts a Node.js process that holds about 200 MB and spins for a moment:
    // `bun run` starts the shell, the shell starts Node.js, as `vite build` is started.
    const hold =
      "node -e 'const a = Buffer.alloc(200e6, 1); let s = 0; for (let i = 0; i < 3e7; i++) s += a[i % 1000]; console.log(s > 0)'"
    const root = repository(`sh -c "${hold.replaceAll('"', '\\"')}" sh`)
    const probe = path.join(root, "probe.ts")
    writeFileSync(
      probe,
      `import { runBuild } from ${JSON.stringify(path.resolve(import.meta.dirname, "../bench/slice.ts"))}\n` +
        `import { openSync } from "node:fs"\n` +
        `console.log(JSON.stringify(runBuild(${JSON.stringify(path.join(root, "apps/web"))}, process.env, openSync("/dev/null", "w"))))\n`
    )
    // Under Bun, as a session runs; this test runner is Node.js, which cannot read a child's usage.
    const result = spawnSync("bun", [probe], { encoding: "utf8" })
    expect(result.status, result.stderr).toBe(0)
    const usage = JSON.parse(result.stdout) as {
      status: number
      memory: number
      cpu: number
    }
    expect(usage.status).toBe(0)
    expect(usage.memory).toBeGreaterThan(200e6)
    expect(usage.cpu).toBeGreaterThan(10)
  })

  it("totals a round over the apps: a sum, or for peak memory the largest", () => {
    expect(overApps("build", [1000, 2000, 500])).toBe(3500)
    expect(overApps("buildCpu", [1500, 2500])).toBe(4000)
    expect(overApps("buildMemory", [300e6, 500e6, 400e6])).toBe(500e6)
  })
})
