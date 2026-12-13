/**
 * What a CI session measures, settled once before any part starts (`bench.yml`'s `session` job):
 * the exact Kirana release, the parts to run, and the parts it may be published without. Every
 * part then installs that one release. Left to each job, `latest` was resolved by each runner when
 * it started, so a release that landed while a session ran gave its parts different releases, and
 * `src/merge.ts` refused them hours later.
 *
 *   VERSION=latest PARTS= PUBLISH_WITHOUT= bun src/session.ts
 *
 * It writes `version`, `parts` and `publish-without` (JSON lists) to `$GITHUB_OUTPUT`, or prints
 * them without it.
 */
import { execFileSync } from "node:child_process"
import { appendFileSync } from "node:fs"

import { MAY_GO_WITHOUT, partList, partsToRun } from "./parts.ts"
import type { PartName } from "./parts.ts"

const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/

/**
 * The exact release `asked` names: npm's `latest` tag read once, or a version checked to be on
 * npm. `view` answers `npm view <spec> version`, or `undefined` when npm has no such release.
 */
export function resolveVersion(
  asked: string,
  view: (spec: string) => string | undefined
): string {
  const wanted = asked.trim() || "latest"
  if (wanted !== "latest" && !VERSION.test(wanted))
    throw new Error(`version: not a version or \`latest\`: ${wanted}`)
  const found = view(`@kirana-style/core@${wanted}`)?.trim()
  if (!found)
    throw new Error(`version: npm has no @kirana-style/core@${wanted}`)
  if (!VERSION.test(found))
    throw new Error(`version: npm answered ${JSON.stringify(found)}`)
  return found
}

export type Session = {
  version: string
  parts: PartName[]
  publishWithout: PartName[]
}

/** The session from the workflow's inputs: a wrong one stops it before any part runs. */
export function settle(
  inputs: { version: string; parts: string; publishWithout: string },
  view: (spec: string) => string | undefined
): Session {
  return {
    version: resolveVersion(inputs.version, view),
    parts: partsToRun(inputs.parts),
    publishWithout: partList(
      inputs.publishWithout,
      MAY_GO_WITHOUT,
      "publish-without"
    ),
  }
}

/** `npm view`, with no answer for a release npm does not have. */
function npmView(spec: string): string | undefined {
  try {
    return execFileSync("npm", ["view", spec, "version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    })
  } catch {
    return undefined
  }
}

if (import.meta.main) {
  let session: Session
  try {
    session = settle(
      {
        version: process.env.VERSION ?? "latest",
        parts: process.env.PARTS ?? "",
        publishWithout: process.env.PUBLISH_WITHOUT ?? "",
      },
      npmView
    )
  } catch (error) {
    console.error(
      `${process.env.GITHUB_ACTIONS ? "::error::" : ""}${(error as Error).message}`
    )
    process.exit(1)
  }
  const lines = [
    `version=${session.version}`,
    `parts=${JSON.stringify(session.parts)}`,
    `publish-without=${JSON.stringify(session.publishWithout)}`,
  ]
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`)
  console.log(lines.join("\n"))
}
