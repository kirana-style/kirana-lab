/**
 * A session's phases, each followed by the files: `run.ts` writes `results.json` and `report.md`
 * after every phase, so a session that fails, or that its job's time limit stops, leaves what it
 * measured before, in a file that says it is partial (`meta.partial`). Each write replaces the last
 * whole: a reader never meets a file half written.
 */
import { renameSync, writeFileSync } from "node:fs"

import type { PartialSession, Phase, PhaseTime } from "./results.ts"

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
 * is still to come (`partial`), and with `undefined` once every step is done, and each time with
 * when every phase begun so far started and ended (`meta.phases`). A step that throws is saved as
 * the phase that failed, with its error, and the error is thrown again.
 */
export async function runPhases(
  steps: readonly Step[],
  save: (partial: PartialSession | undefined, phases: PhaseTime[]) => void,
  now: () => Date = () => new Date()
): Promise<void> {
  const planned = steps.map((step) => step.phase)
  const completed: Phase[] = []
  const phases: PhaseTime[] = []
  for (const { phase, run } of steps) {
    const time: PhaseTime = { phase, started: now().toISOString() }
    phases.push(time)
    try {
      await run()
    } catch (error) {
      time.ended = now().toISOString()
      save(
        {
          planned,
          completed: [...completed],
          failed: {
            phase,
            error: error instanceof Error ? error.message : String(error),
          },
        },
        structuredClone(phases)
      )
      throw error
    }
    time.ended = now().toISOString()
    completed.push(phase)
    save(
      completed.length < planned.length
        ? { planned, completed: [...completed] }
        : undefined,
      structuredClone(phases)
    )
  }
  if (steps.length === 0) save(undefined, [])
}
