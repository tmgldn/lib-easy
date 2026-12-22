import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { build } from "../build/build.ts";
import { ExpectedError } from "../util/error.ts";
import { exec, readExec, stdoutExec } from "../util/exec.ts";
import { readGitStatus } from "../util/git.ts";
import { getInstallSize } from "../util/installSize.ts";
import { writePrepushState } from "../util/prepushState.ts";
import { generateReadme, measureCoveragePercent, readGeneratedReadme } from "../util/readme.ts";

/** The check suite shared by prePush and the end of a lib-easy upgrade chain. */
export async function runChecks(): Promise<void> {
  if (!(await readExec("knip", ["--version"])).exitCode) {
    await exec("knip");
  }
  await exec("biome", ["ci", "--reporter=concise"]);
  await exec("node", ["--test", "src/**/*.test.ts"]);
  await build();
}

export async function prePush(): Promise<void> {
  await runChecks();
  await updateBadgesAndCommit();
  // record that the checks ran on this exact state; prePublish requires this record
  await writePrepushState();
}

/**
 * Refs the pre-push hook receives on stdin, one "<local ref> <sha> <remote ref> <sha>"
 * line per pushed ref. Empty when not running as a hook (interactive terminal).
 */
async function readPushedRefs(): Promise<string[]> {
  if (process.stdin.isTTY) {
    return [];
  }
  return new Promise((resolve) => {
    let data = "";
    process.stdin.on("data", (chunk: Buffer) => {
      data += chunk.toString("utf8");
    });
    process.stdin.on("end", () => {
      resolve(
        data
          .split("\n")
          .map((line) => line.split(" ")[0] ?? "")
          .filter((ref) => ref.startsWith("refs/")),
      );
    });
    process.stdin.resume();
  });
}

/**
 * Regenerate README.md and the badges from the current state, auto-committing any
 * changes. The new commit cannot join the push that triggered this hook (git resolves
 * the pushed refs before running it), so the push is aborted and must be re-run.
 */
export async function updateBadgesAndCommit(): Promise<void> {
  // only auto-commit when the current branch is actually being pushed; a manual
  // a manual `le git-hook pre-push` or a tag-only push leaves the working tree alone
  const refs = await readPushedRefs();
  const { branch } = await readGitStatus();
  if (!refs.includes(`refs/heads/${branch}`)) {
    console.log("current branch is not being pushed; skipping badge auto-commit");
    return;
  }
  if (!existsSync("docs/SOURCE.md")) {
    return;
  }
  try {
    await readGeneratedReadme();
  } catch {
    console.log("README.md is not lib-easy generated; skipping badge update");
    return;
  }
  const status = await stdoutExec("git", ["status", "--porcelain"]);
  if (status.exitCode !== 0) {
    return;
  }
  const generatedFilesDirty = status.stdout.split("\n").some((line) => {
    if (line.trim() === "") {
      return false;
    }
    const path = line.slice(3);
    return path === "README.md" || path.startsWith("docs/badges/");
  });
  if (generatedFilesDirty) {
    console.log("README.md or badges have uncommitted changes; skipping badge update");
    return;
  }

  const pkgJson = JSON.parse(await readFile("package.json", "utf8")) as { version?: unknown };
  const version = typeof pkgJson.version === "string" ? pkgJson.version : "0.0.0";
  const coveragePercent = await measureCoveragePercent();
  const packageSize = await getInstallSize();
  const changed = await generateReadme({ version, coveragePercent, packageSize });
  if (!changed) {
    return;
  }

  const paths = ["README.md", ...(existsSync("docs/badges") ? ["docs/badges"] : [])];
  try {
    await exec("git", ["add", ...paths]);
    await exec("git", ["commit", "-m", "ci: update badges"]);
  } catch (error) {
    // roll back so the next push retries cleanly instead of self-locking out through
    // the dirty guard; safe because the guard guaranteed these paths were clean before
    await readExec("git", ["restore", "--staged", "--worktree", "--", ...paths]);
    await readExec("git", ["clean", "-fd", "--", ...paths]);
    console.error("generated files were restored; fix the commit problem and push again");
    throw error;
  }
  throw new ExpectedError(
    'badges were out of date and have been committed ("ci: update badges")' +
      "\nrun git push again to include the update",
  );
}
