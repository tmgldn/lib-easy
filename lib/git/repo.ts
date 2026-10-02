import { capture } from "../util/spawn.ts";

export interface EnsureRepoResult {
  /** True when a repository was created; false when one already existed. */
  created: boolean;
  /** Present when a repository could neither be detected nor created. */
  gitError?: string;
}

/**
 * Makes sure the directory at root is inside a git repository, running
 * `git init -b main` when it is not. The release flow requires main, so a
 * fresh repository starts on it rather than git's configured default branch.
 */
export function ensureGitRepo(root: string): EnsureRepoResult {
  const inside = capture("git", ["rev-parse", "--git-dir"], { cwd: root });
  if (inside.status === 0) {
    return { created: false };
  }
  const created = capture("git", ["init", "-b", "main"], { cwd: root });
  if (created.status !== 0) {
    const message = `${created.stderr}`.trim();
    return {
      created: false,
      gitError: message === "" && created.error !== undefined ? `${created.error}` : message,
    };
  }
  return { created: true };
}
