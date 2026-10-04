/**
 * The tier-aware writer. What sync may write depends on the tier of each
 * contract entry: lib-easy-owned files (the git repository and its generated
 * hooks) are written whenever they differ; seeded, user-owned package.json
 * keys are created but never overwritten; advisory files (tsconfig.json,
 * biome.json, .gitignore, the boilerplate seeds) are created only when
 * missing, and drift on them is a finding rather than a write. The one key
 * sync keeps current is the lib-easy devDependency range, which tracks the
 * running version.
 */

import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readTextIfExists } from "../util/json.ts";
import { capture } from "../util/spawn.ts";
import {
  biomeJson,
  CLI_SEEDS,
  gitignoreText,
  HOOK_NAMES,
  hasNoTs,
  hookLauncher,
  hooksDir,
  LIB_SEEDS,
  type SeedFile,
  tsconfigJson,
} from "./contract.ts";
import { applyManifest } from "./manifest.ts";

export type ApplyAction = "created" | "updated" | "kept";

export interface EntryOutcome {
  action: ApplyAction;
  /** Report target: a project-relative path or a package.json key path. */
  target: string;
  /** What differs, for the report sync prints when it does not write. */
  reason?: string;
}

export interface ApplyResult {
  outcomes: EntryOutcome[];
  /** True when the dependency range was written and `npm install` is needed. */
  rangeChanged: boolean;
}

export interface ApplyOptions {
  /** Report the drift without writing anything. */
  dryRun?: boolean;
  /**
   * The lib-easy package itself: it develops from source, so it carries none
   * of the consumer wiring (no seeded manifest keys, no generated hooks).
   */
  self?: boolean;
}

/** Writes lib-easy-owned content, only when it differs from what is on disk. */
async function writeOwnedFile(
  path: string,
  content: string,
  target: string,
  dryRun: boolean,
): Promise<EntryOutcome> {
  const existing = await readTextIfExists(path);
  if (existing === content) {
    return { action: "kept", target };
  }
  if (!dryRun) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    // biome-ignore lint/style/noMagicNumbers: adds executable bit
    await chmod(path, 0o755);
  }
  return {
    action: existing === null ? "created" : "updated",
    target,
    reason: existing === null ? "missing" : "content differs from what lib-easy generates",
  };
}

/** Creates advisory content, only when the file does not exist. */
async function createIfMissing(
  path: string,
  content: string,
  target: string,
  dryRun: boolean,
): Promise<EntryOutcome> {
  if (existsSync(path)) {
    return { action: "kept", target };
  }
  if (!dryRun) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  return { action: "created", target, reason: "missing" };
}

function inGitRepo(root: string): boolean {
  return capture("git", ["rev-parse", "--git-dir"], { cwd: root }).status === 0;
}

/** Makes sure the directory is inside a git repository, on branch main when one is created. */
function ensureGitRepo(root: string): "created" | "kept" {
  if (inGitRepo(root)) {
    return "kept";
  }
  const result = capture("git", ["init", "-b", "main"], { cwd: root });
  if (result.status !== 0) {
    throw new Error(`could not create a git repository: ${result.stderr.trim()}`);
  }
  return "created";
}

/** lib-easy-owned entries: the git repository and its generated hooks. */
async function applyOwned(root: string, outcomes: EntryOutcome[], dryRun: boolean): Promise<void> {
  if (!dryRun && ensureGitRepo(root) === "created") {
    outcomes.push({
      action: "created",
      target: "git repository on branch main",
      reason: "missing",
    });
  }
  if (dryRun && !inGitRepo(root)) {
    return;
  }
  const dir = hooksDir(root);
  if (dir === null) {
    return;
  }
  const hookOutcomes = await Promise.all(
    HOOK_NAMES.map((hook) =>
      writeOwnedFile(join(root, dir, hook), hookLauncher(hook), `${dir}/${hook}`, dryRun),
    ),
  );
  outcomes.push(...hookOutcomes);
}

/** Advisory files, created only when missing, so user edits are never clobbered. */
async function applyAdvisory(
  root: string,
  outcomes: EntryOutcome[],
  dryRun: boolean,
): Promise<void> {
  const advisory: SeedFile[] = [
    { path: "tsconfig.json", content: tsconfigJson() },
    { path: "biome.json", content: biomeJson() },
    { path: ".gitignore", content: gitignoreText() },
  ];
  const results = await Promise.all(
    advisory.map((file) => createIfMissing(join(root, file.path), file.content, file.path, dryRun)),
  );
  outcomes.push(...results);
}

/**
 * Seeds: boilerplate for pristine slots only, so a slot the user has taken
 * ownership of is never re-added, and a deleted hello world stays deleted.
 */
async function applySeeds(root: string, outcomes: EntryOutcome[], dryRun: boolean): Promise<void> {
  const libPristine = await hasNoTs(root, "lib");
  const cliPristine = await hasNoTs(root, "cli");
  const seeds = [...(libPristine ? LIB_SEEDS : []), ...(cliPristine ? CLI_SEEDS : [])];
  const results = await Promise.all(
    seeds.map((seed) => createIfMissing(join(root, seed.path), seed.content, seed.path, dryRun)),
  );
  outcomes.push(...results);
}

/** Applies the contract to the project at root and reports every entry. */
export async function applyContract(
  root: string,
  options: ApplyOptions = {},
): Promise<ApplyResult> {
  const dryRun = options.dryRun ?? false;
  const self = options.self ?? false;
  const outcomes: EntryOutcome[] = [];
  let rangeChanged = false;

  // lib-easy-owned: the git repository and its generated hooks.
  if (!self) {
    await applyOwned(root, outcomes, dryRun);
  }

  // Advisory: created only when missing, so user edits are never clobbered.
  await applyAdvisory(root, outcomes, dryRun);

  // Seeds: boilerplate for pristine slots only, so a slot the user has taken
  // ownership of is never re-added, and a deleted hello world stays deleted.
  await applySeeds(root, outcomes, dryRun);

  // Seeded, user-owned: package.json keys, plus the dependency range sync keeps current.
  if (!self) {
    rangeChanged = await applyManifest(root, outcomes, dryRun);
  }

  return { outcomes, rangeChanged };
}
