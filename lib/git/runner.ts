/**
 * The git seam: everything in the release path talks to git through a
 * `GitRunner`, so the mock package sandbox can substitute an in-memory
 * implementation and the release flow becomes testable without real git.
 */

import { type CapturedResult, capture, runAttached } from "../util/spawn.ts";

export interface GitRunner {
  /** Runs a git subcommand, capturing stdout/stderr as utf8. */
  capture: (args: readonly string[], cwd: string) => CapturedResult;
  /** Runs a git subcommand with inherited stdio. */
  run: (args: readonly string[], cwd: string) => Promise<number | null>;
}

/** The real git on PATH. */
export const realGit: GitRunner = {
  capture: (args, cwd) => capture("git", args, { cwd }),
  run: (args, cwd) => runAttached("git", args, { cwd }),
};
