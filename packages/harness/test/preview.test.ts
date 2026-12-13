import { mkdirSync, mkdtempSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"

import { describe, expect, it } from "vite-plus/test"

import {
  previewCommand,
  servePreviews,
  startFailure,
  stopPreviews,
} from "../src/preview.ts"

/** A port nothing listens on: asked of the system, then given back. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })

/** An app folder with a build in it, which is all `servePreviews` asks of one. */
function app() {
  const directory = mkdtempSync(path.join(tmpdir(), "kirana-lab-test-"))
  mkdirSync(path.join(directory, "dist"))
  return directory
}

/** A program run by this Node.js in place of `vite preview`, told its port. */
const node =
  (script: string) =>
  (port: string): [string, string[]] => [process.execPath, ["-e", script, port]]

describe("previewCommand", () => {
  // Two builds of one app are served from one folder, which Vite refuses without it.
  it("serves a build beside another of the same project", () => {
    expect(previewCommand("3401")).toEqual([
      "bunx",
      ["vite", "preview", "--port", "3401", "--strictPort", "--bypass-lock"],
    ])
  })
})

describe("startFailure", () => {
  const preview = { name: "kirana", url: "http://localhost:3401" }

  it("says how a server ended, with the end of what it printed", () => {
    expect(
      startFailure(preview, {
        ended: "exit code 1",
        answer: "no connection",
        output:
          "error when starting preview server:\n  Plugin: vite:command-lock\n",
      })
    ).toBe(
      "kirana: http://localhost:3401 stopped before it answered (exit code 1)\n" +
        "error when starting preview server:\n  Plugin: vite:command-lock"
    )
  })

  it("says what a server that kept running last answered", () => {
    expect(startFailure(preview, { answer: "HTTP 500", output: "" })).toBe(
      "kirana: http://localhost:3401 did not answer within a minute (HTTP 500)"
    )
  })
})

describe("servePreviews", () => {
  it("waits for every server, two of one folder included", async () => {
    const directory = app()
    const [first, second] = [await freePort(), await freePort()]
    const listen =
      'require("node:http").createServer((_, response) => response.end("ok")).listen(Number(process.argv[1]))'
    const servers = await servePreviews(
      [
        { name: "kirana", url: `http://localhost:${first}`, directory },
        { name: "kirana-hashed", url: `http://localhost:${second}`, directory },
      ],
      { command: node(listen), pause: 20 }
    )
    try {
      expect(servers).toHaveLength(2)
      expect((await fetch(`http://localhost:${second}`)).ok).toBe(true)
    } finally {
      stopPreviews(servers)
    }
  })

  it("reports a server that stops at once, with its output, and stops the others", async () => {
    const directory = app()
    const [first, second] = [await freePort(), await freePort()]
    // The first listens; the second prints why it cannot and exits, as a refused preview does.
    const script =
      `if (process.argv[1] === "${first}") require("node:http").createServer((_, response) => response.end("ok")).listen(${first})\n` +
      'else { console.error("Found another Vite preview process for this project"); process.exit(1) }'
    const started = Date.now()
    await expect(
      servePreviews(
        [
          { name: "kirana", url: `http://localhost:${first}`, directory },
          {
            name: "kirana-hashed",
            url: `http://localhost:${second}`,
            directory,
          },
        ],
        { command: node(script), pause: 20 }
      )
    ).rejects.toThrow(
      `kirana-hashed: http://localhost:${second} stopped before it answered (exit code 1)\n` +
        "Found another Vite preview process for this project"
    )
    // At once, not after the minute a server is given to start.
    expect(Date.now() - started).toBeLessThan(20_000)
    await expect(fetch(`http://localhost:${first}`)).rejects.toThrow()
  })

  it("names each server as it starts, before it answers, so a caller stopped meanwhile can stop it", async () => {
    const directory = app()
    const port = await freePort()
    const seen: number[] = []
    let answered = false
    // Answers only after a while: the server is named before then.
    const slow = `setTimeout(() => require("node:http").createServer((_, response) => response.end("ok")).listen(${port}), 300)`
    const waiting = servePreviews(
      [{ name: "kirana", url: `http://localhost:${port}`, directory }],
      {
        command: node(slow),
        pause: 20,
        started: (server) => seen.push(server.pid!),
      }
    ).then((servers) => {
      answered = true
      return servers
    })
    expect(seen).toHaveLength(1)
    expect(answered).toBe(false)
    const servers = await waiting
    stopPreviews(servers)
    expect(servers.map((server) => server.pid)).toEqual(seen)
  })

  it("names the build that is missing before it starts anything", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "kirana-lab-test-"))
    await expect(
      servePreviews([
        {
          name: "kirana",
          url: "http://localhost:1",
          directory,
          dist: "dist-hashed",
        },
      ])
    ).rejects.toThrow(
      `kirana: no build in ${directory}/dist-hashed; build it first`
    )
  })
})
