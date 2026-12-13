/**
 * A session's phases, each followed by the files: `run.ts` writes `results.json` and `report.md`
 * after every phase, so a session that fails, or that its job's time limit stops, leaves what it
 * measured before, in a file that says it is partial (`meta.partial`). Each write replaces the last
 * whole: a reader never meets a file half written.
 */
import { renameSync, writeFileSync } from "node:fs"

import type { PartialSession, Phase } from "./results.ts"

/** Writes `text` to `file` through a temporary file beside it, renamed over it once complete. */
export function writeAtomic(file: string, text: string) {
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, text)
  renameSync(temporary, file)
}

export type Step = {
  phase: Phase
  run: () => void | Promise<void>
}

/**
 * Runs the steps in order and calls `save` after each: with where the session stands while a step
 * is still to come (`partial`), and with `undefined` once every step is done. A step that throws is
 * saved as the phase that failed, with its error, and the error is thrown again.
 */
export async function runPhases(
  steps: readonly Step[],
  save: (partial: PartialSession | undefined) => void
): Promise<void> {
  const planned = steps.map((step) => step.phase)
  const completed: Phase[] = []
  for (const { phase, run } of steps) {
    try {
      await run()
    } catch (error) {
      save({
        planned,
        completed: [...completed],
        failed: {
          phase,
          error: error instanceof Error ? error.message : String(error),
        },
      })
      throw error
    }
    completed.push(phase)
    save(
      completed.length < planned.length
        ? { planned, completed: [...completed] }
        : undefined
    )
  }
  if (steps.length === 0) save(undefined)
}
