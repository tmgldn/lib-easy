import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { capture } from "../util/spawn.ts";
import {
  biomeJson,
  gitignoreText,
  HOOK_NAMES,
  hasNoTs,
  hookLauncher,
  hooksDir,
  type SeedFile,
  SRC_SEEDS,
  tsconfigJson,
} from "./contract.ts";
import { applyManifest } from "./manifest.ts";

type ApplyAction = "created" | "updated" | "kept";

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

async function writeOwnedFile(
  path: string,
  content: string,
  target: string,
): Promise<EntryOutcome> {
  let existing: string | null;
  try {
    existing = await readFile(path, "utf8");
  } catch {
    existing = null;
  }

  if (existing === content) {
    return { action: "kept", target };
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  // biome-ignore lint/style/noMagicNumbers: adds executable bit
  await chmod(path, 0o755);
  return {
    action: existing === null ? "created" : "updated",
    target,
    reason: existing === null ? "missing" : "content differs from what lib-easy generates",
  };
}

async function createIfMissing(
  path: string,
  content: string,
  target: string,
): Promise<EntryOutcome> {
  if (existsSync(path)) {
    return { action: "kept", target };
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return { action: "created", target, reason: "missing" };
}

function inGitRepo(): boolean {
  return capture("git", ["rev-parse", "--git-dir"]).status === 0;
}

function ensureGitRepo(): "created" | "kept" {
  if (inGitRepo()) {
    return "kept";
  }
  const result = capture("git", ["init", "-b", "main"]);
  if (result.status !== 0) {
    throw new Error(`could not create a git repository: ${result.stderr.trim()}`);
  }
  return "created";
}

async function applyOwned(outcomes: EntryOutcome[]): Promise<void> {
  if (ensureGitRepo() === "created") {
    outcomes.push({
      action: "created",
      target: "git repository on branch main",
      reason: "missing",
    });
  }
  const dir = hooksDir();
  if (dir === null) {
    return;
  }
  const hookOutcomes = await Promise.all(
    HOOK_NAMES.map((hook) =>
      writeOwnedFile(resolve(dir, hook), hookLauncher(hook), `${dir}/${hook}`),
    ),
  );
  outcomes.push(...hookOutcomes);
}

async function applyAdvisory(outcomes: EntryOutcome[]): Promise<void> {
  const advisory: SeedFile[] = [
    { path: "tsconfig.json", content: tsconfigJson() },
    { path: "biome.json", content: biomeJson() },
    { path: ".gitignore", content: gitignoreText() },
  ];
  const results = await Promise.all(
    advisory.map((file) => createIfMissing(resolve(file.path), file.content, file.path)),
  );
  outcomes.push(...results);
}

async function applySeeds(outcomes: EntryOutcome[]): Promise<void> {
  const seeds = (await hasNoTs("src")) ? SRC_SEEDS : [];
  const results = await Promise.all(
    seeds.map((seed) => createIfMissing(resolve(seed.path), seed.content, seed.path)),
  );
  outcomes.push(...results);
}

export async function applyContract(): Promise<ApplyResult> {
  const outcomes: EntryOutcome[] = [];
  let rangeChanged = false;

  // lib-easy-owned: the git repository and its generated hooks.
  await applyOwned(outcomes);

  // Advisory: created only when missing, so user edits are never clobbered.
  await applyAdvisory(outcomes);

  // Seeds: boilerplate for pristine slots only, so a slot the user has taken
  // ownership of is never re-added, and a deleted hello world stays deleted.
  await applySeeds(outcomes);

  // Seeded, user-owned: package.json keys, plus the dependency range sync keeps current.
  rangeChanged = await applyManifest(outcomes);

  return { outcomes, rangeChanged };
}
