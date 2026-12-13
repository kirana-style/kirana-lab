import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { measureBuilds } from "../bench/slice.ts"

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
})
