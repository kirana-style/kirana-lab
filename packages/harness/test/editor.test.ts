import { chmodSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import { check } from "../bench/editor.ts"

/** A stand-in for `kirana-style`: a shell script of the given body. */
function command(body: string) {
  const directory = mkdtempSync(path.join(tmpdir(), "kirana-lab-check-"))
  const file = path.join(directory, "kirana-style")
  writeFileSync(file, `#!/bin/sh\n${body}\n`)
  chmodSync(file, 0o755)
  return { command: file, cwd: directory }
}

describe("check", () => {
  it("times a check that ends as one does: clean, or with errors reported", () => {
    for (const code of [0, 1]) {
      const result = check(command(`exit ${code}`))
      expect(result).toHaveProperty("ms")
      expect((result as { ms: number }).ms).toBeGreaterThan(0)
    }
  })

  it("never times a crash, a refused configuration or a signal as a check", () => {
    expect(
      check(command("echo 'thread main panicked at lib.rs' >&2; exit 101"))
    ).toEqual({
      failed:
        "kirana-style check ended with exit 101: thread main panicked at lib.rs",
    })
    expect(check(command("exit 2"))).toEqual({
      failed: "kirana-style check ended with exit 2",
    })
    expect(check(command("kill -SEGV $$"))).toEqual({
      failed: "kirana-style check ended with stopped by SIGSEGV",
    })
  })
})
