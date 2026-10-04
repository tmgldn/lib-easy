/**
 * The git status surface of the release flow: the branch, its upstream
 * relationship and the worktree state, read through the spawn seam.
 */

import { capture } from "../util/spawn.ts";

export interface GitStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  clean: boolean;
  remotes: string[];
}

const BRANCH_AB_PATTERN = /^# branch\.ab \+(\d+) -(\d+)$/;

/** The ahead/behind counts of a `# branch.ab` line, or null when it is malformed. */
function branchCounts(line: string): { ahead: number; behind: number } | null {
  const match = BRANCH_AB_PATTERN.exec(line.trim());
  if (match === null) {
    return null;
  }
  return {
    ahead: Number.parseInt(match[1] ?? "0", 10),
    behind: Number.parseInt(match[2] ?? "0", 10),
  };
}

/** The branch and worktree state parsed from `git status --porcelain=2 --branch`. */
function parseStatusLines(stdout: string): Omit<GitStatus, "remotes"> {
  let branch = "";
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let clean = true;
  for (const line of stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      branch = line.slice("# branch.head ".length).trim();
    } else if (line.startsWith("# branch.upstream ")) {
      upstream = line.slice("# branch.upstream ".length).trim();
    } else if (line.startsWith("# branch.ab ")) {
      const counts = branchCounts(line);
      if (counts !== null) {
        ({ ahead, behind } = counts);
      }
    } else if (!line.startsWith("# ") && line.trim() !== "") {
      // Header lines all start with "# "; anything else is a worktree change.
      clean = false;
    }
  }
  return { branch, upstream, ahead, behind, clean };
}

/** The branch, its upstream relationship, the worktree state and the remotes. */
export function readGitStatus(root: string): GitStatus {
  const status = capture("git", ["--no-optional-locks", "status", "--porcelain=2", "--branch"], {
    cwd: root,
  });
  if (status.status !== 0) {
    throw new Error("not a git repository (or git failed)");
  }
  const remotes = capture("git", ["remote"], { cwd: root })
    .stdout.split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return { ...parseStatusLines(status.stdout), remotes };
}
