/**
 * `vite preview` for the builds a step reads, each in its own process group, and the wait until
 * every one answers.
 *
 * Two of them often share a project folder: an app's Kirana build and the same app built with the
 * other naming (`src/targets.ts`). Vite refuses a second preview of one project unless it is told
 * `--bypass-lock`, and which of the two it refuses is a race, so every preview is started with it.
 * A server's output goes to a file and is printed when the server does not come up, and one that
 * stops is reported at once, not after the deadline.
 */
import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

export type Preview = {
  /** The target's name, for a message. */
  name: string
  /** What the wait asks for: the server's address, with the page a step opens first. */
  url: string
  /** The app's folder, where `vite preview` runs. */
  directory: string
  /** The build folder under it, and the environment the variant's config needs. */
  dist?: string
  env?: Record<string, string>
}

/** The command that serves a build on `port`. */
export function previewCommand(port: string): [string, string[]] {
  return [
    "bunx",
    ["vite", "preview", "--port", port, "--strictPort", "--bypass-lock"],
  ]
}

/** Stops servers `servePreviews` started, each with the process `bunx` started under it. */
export function stopPreviews(servers: readonly ChildProcess[]) {
  for (const server of servers) {
    try {
      process.kill(-server.pid!, "SIGTERM")
    } catch {
      server.kill()
    }
  }
}

/**
 * Why a preview is not up, in words a log can be read by: how it ended or what it last answered,
 * then the end of what it printed.
 */
export function startFailure(
  { name, url }: Pick<Preview, "name" | "url">,
  { ended, answer, output }: { ended?: string; answer: string; output: string }
): string {
  const what =
    ended === undefined
      ? `did not answer within a minute (${answer})`
      : `stopped before it answered (${ended})`
  const printed = output.trim()
  return `${name}: ${url} ${what}${printed ? `\n${printed.slice(-4000)}` : ""}`
}

/**
 * Starts a server for every build and waits for each to answer. `command` is `previewCommand`
 * unless a test starts something else.
 */
export async function servePreviews(
  previews: readonly Preview[],
  {
    command = previewCommand,
    deadline = 60_000,
    pause = 500,
    started: onStart,
  }: {
    command?: (port: string) => [string, string[]]
    deadline?: number
    pause?: number
    /**
     * Called with each server as it starts, before any answers: a caller stopped while it waits
     * (`conformance/run.ts` on SIGTERM) can stop them too.
     */
    started?: (server: ChildProcess) => void
  } = {}
): Promise<ChildProcess[]> {
  for (const { name, directory, dist = "dist" } of previews)
    if (!existsSync(path.join(directory, dist)))
      throw new Error(
        `${name}: no build in ${directory}/${dist}; build it first`
      )
  const logs = mkdtempSync(path.join(tmpdir(), "kirana-lab-preview-"))
  const started = previews.map((preview, index) => {
    const log = path.join(logs, `${index}.log`)
    const file = openSync(log, "w")
    const [program, args] = command(new URL(preview.url).port)
    const server = spawn(program, args, {
      cwd: preview.directory,
      env: { ...process.env, ...preview.env },
      stdio: ["ignore", file, file],
      // Its own process group, so stopping it stops the Vite process `bunx` starts too.
      detached: true,
    })
    closeSync(file)
    onStart?.(server)
    const state: { ended?: string } = {}
    server.on("error", (error) => (state.ended = error.message))
    server.on(
      "exit",
      (code, signal) => (state.ended = signal ?? `exit code ${code}`)
    )
    return { preview, server, log, state }
  })
  const servers = started.map(({ server }) => server)
  for (const { preview, log, state } of started) {
    const until = Date.now() + deadline
    for (;;) {
      const answer = await fetch(preview.url).then(
        (response) => (response.ok ? undefined : `HTTP ${response.status}`),
        () => "no connection"
      )
      if (answer === undefined) break
      if (state.ended !== undefined || Date.now() > until) {
        stopPreviews(servers)
        throw new Error(
          startFailure(preview, {
            ended: state.ended,
            answer,
            output: readFileSync(log, "utf8"),
          })
        )
      }
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
  }
  return servers
}
