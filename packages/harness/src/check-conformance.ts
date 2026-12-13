/**
 * One conformance run (`conformance/run.ts`) from a session, within a time limit: a run that hangs
 * ends as a failed run named as timed out, and the session goes on, instead of holding its job until
 * GitHub stops it and nothing is recorded.
 *
 * The limit is longer than any real run: CI's conformance job, which builds every app and checks
 * all four in turn, takes about an hour and a half, and the scale curve's three checks about half an
 * hour together. On the limit the run gets SIGTERM, on which it stops the comparison it is running
 * and the preview servers it started.
 */
import { spawnSync } from "node:child_process"
import path from "node:path"

import { conformanceFailure, conformanceOutcome } from "./results.ts"

/** Minutes a conformance run may take before it is stopped (`run.ts --conformance-timeout`). */
export const CONFORMANCE_TIMEOUT_MINUTES = 90

export type Checked = {
  outcome: "passed" | "failed"
  /** Why a failed run gave no verdict (`meta.conformanceFailures`); absent for a verdict. */
  failure?: string
}

export function checkConformance(
  app: string,
  {
    what = app,
    naming,
    timeout = CONFORMANCE_TIMEOUT_MINUTES * 60_000,
    script = path.join(import.meta.dirname, "../conformance/run.ts"),
    log = console.error,
  }: {
    /** How messages name the run: the app, or `scale-curve at 1000 components`. */
    what?: string
    naming?: string
    /** Milliseconds. */
    timeout?: number
    /** The script to run, `conformance/run.ts` unless a test runs another. */
    script?: string
    log?: (line: string) => void
  } = {}
): Checked {
  const result = spawnSync(
    process.execPath,
    [script, "--app", app, "--serve", ...(naming ? ["--naming", naming] : [])],
    { stdio: "inherit", timeout, killSignal: "SIGTERM" }
  )
  const timedOut =
    (result.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT"
  const failure = conformanceFailure({
    status: result.status,
    signal: result.signal,
    timedOut,
    limit: timeout,
  })
  if (timedOut) {
    log(
      `${process.env.GITHUB_ACTIONS ? "::error::" : ""}conformance for ${what} ${failure}: it was stopped and is recorded as failed.`
    )
    return { outcome: "failed", failure }
  }
  return {
    outcome: conformanceOutcome(result.status, what, log),
    ...(failure ? { failure } : {}),
  }
}
