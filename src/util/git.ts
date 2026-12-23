import { ExpectedError } from "./error.ts";
import { stdoutExec } from "./exec.ts";

export interface GitStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  isClean: boolean;
  hasUnstaged: boolean;
  remotes: string[];
}

const BRANCH_AB_PATTERN = /^# branch\.ab \+(\d+) -(\d+)$/;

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

function parseStatusLines(stdout: string): Omit<GitStatus, "remotes"> {
  let branch = "";
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let isClean = true;
  let hasUnstaged = false;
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
      if (line[0] === "?" || line[3] !== ".") {
        hasUnstaged = true;
      }
      isClean = false;
    }
  }
  return { branch, upstream, ahead, behind, isClean, hasUnstaged };
}

export async function readGitStatus(): Promise<GitStatus> {
  const status = await stdoutExec("git", [
    "--no-optional-locks",
    "status",
    "--porcelain=2",
    "--branch",
  ]);
  if (status.exitCode !== 0) {
    throw new ExpectedError("not a git repository (or git failed)");
  }
  const remotes = (await stdoutExec("git", ["remote"])).stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return { ...parseStatusLines(status.stdout), remotes };
}

/** Path of the git directory (relative to cwd, or absolute in worktrees). */
export async function gitDir(): Promise<string> {
  const resolved = await stdoutExec("git", ["rev-parse", "--git-dir"]);
  const dir = resolved.stdout.trim();
  if (resolved.exitCode !== 0 || dir === "") {
    throw new ExpectedError("could not locate the git directory");
  }
  return dir;
}
