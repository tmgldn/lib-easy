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
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { readJson, writeJson } from "../util/json.ts";
import { capture } from "../util/spawn.ts";
import {
  ALLOWED_SCRIPTS,
  biomeJson,
  CLI_SEEDS,
  ENGINES_NODE,
  gitignoreText,
  HOOK_NAMES,
  type HookName,
  hasNoTs,
  hookLauncher,
  hooksDir,
  LIB_SEEDS,
  libEasyRange,
  newPackageJson,
  packageName,
  SEEDED_SCRIPTS,
  type SeedFile,
  tsconfigJson,
} from "./contract.ts";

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

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The group under a manifest key: the user's record when it exists, a fresh
 * one when the key is absent, null when the user holds something else there
 * (never overwritten).
 */
function manifestGroup(
  pkg: Record<string, unknown>,
  key: string,
): { value: Record<string, unknown>; created: boolean } | null {
  const existing = pkg[key];
  if (isRecord(existing)) {
    return { value: existing, created: false };
  }
  if (existing === undefined) {
    const fresh: Record<string, unknown> = {};
    pkg[key] = fresh;
    return { value: fresh, created: true };
  }
  return null;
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

/** Seeds the manifest keys lib-easy owns, never overwriting user definitions. */
async function applyManifest(
  root: string,
  outcomes: EntryOutcome[],
  dryRun: boolean,
): Promise<boolean> {
  const manifestPath = join(root, "package.json");
  const missing = !existsSync(manifestPath);
  if (missing && dryRun) {
    outcomes.push({ action: "created", target: "package.json", reason: "missing" });
    return false;
  }
  let pkg: Record<string, unknown>;
  if (missing) {
    pkg = JSON.parse(newPackageJson(packageName(root))) as Record<string, unknown>;
    outcomes.push({ action: "created", target: "package.json", reason: "missing" });
  } else {
    pkg = await readJson<Record<string, unknown>>(manifestPath);
  }
  let changed = missing;
  const seeded: [key: string, values: Record<string, string>][] = [
    ["scripts", SEEDED_SCRIPTS],
    ["allowScripts", ALLOWED_SCRIPTS],
  ];
  for (const [key, values] of seeded) {
    const group = manifestGroup(pkg, key);
    if (group === null) {
      continue;
    }
    if (group.created) {
      changed = true;
      outcomes.push({ action: "created", target: `package.json ${key}`, reason: "missing" });
    }
    for (const [name, value] of Object.entries(values)) {
      if (name in group.value) {
        continue;
      }
      group.value[name] = value;
      changed = true;
      outcomes.push({
        action: "created",
        target: `package.json ${key}.${name}`,
        reason: "missing",
      });
    }
  }
  const engines = manifestGroup(pkg, "engines");
  if (engines !== null) {
    if (engines.created) {
      changed = true;
      outcomes.push({ action: "created", target: "package.json engines", reason: "missing" });
    }
    if (!("node" in engines.value)) {
      engines.value.node = ENGINES_NODE;
      changed = true;
      outcomes.push({ action: "created", target: "package.json engines.node", reason: "missing" });
    }
  }
  let rangeChanged = false;
  const devDependencies = manifestGroup(pkg, "devDependencies");
  if (devDependencies !== null) {
    if (devDependencies.created) {
      changed = true;
      outcomes.push({
        action: "created",
        target: "package.json devDependencies",
        reason: "missing",
      });
    }
    const range = libEasyRange();
    const current = devDependencies.value["lib-easy"];
    if (current !== range) {
      devDependencies.value["lib-easy"] = range;
      changed = true;
      rangeChanged = !dryRun;
      outcomes.push({
        action: current === undefined ? "created" : "updated",
        target: "package.json devDependencies.lib-easy",
        reason: current === undefined ? "missing" : `should be "${range}"`,
      });
    }
  }
  if (changed && !dryRun) {
    await writeJson(manifestPath, pkg);
  }
  return rangeChanged;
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
    if (!dryRun && ensureGitRepo(root) === "created") {
      outcomes.push({
        action: "created",
        target: "git repository on branch main",
        reason: "missing",
      });
    }
    if (!dryRun || inGitRepo(root)) {
      const dir = hooksDir(root);
      if (dir !== null) {
        for (const name of HOOK_NAMES) {
          const hook: HookName = name;
          outcomes.push(
            await writeOwnedFile(
              join(root, dir, hook),
              hookLauncher(hook),
              `${dir}/${hook}`,
              dryRun,
            ),
          );
        }
      }
    }
  }

  // Advisory: created only when missing, so user edits are never clobbered.
  const advisory: SeedFile[] = [
    { path: "tsconfig.json", content: tsconfigJson() },
    { path: "biome.json", content: biomeJson() },
    { path: ".gitignore", content: gitignoreText() },
  ];
  for (const file of advisory) {
    outcomes.push(await createIfMissing(join(root, file.path), file.content, file.path, dryRun));
  }

  // Seeds: boilerplate for pristine slots only, so a slot the user has taken
  // ownership of is never re-added, and a deleted hello world stays deleted.
  const libPristine = await hasNoTs(root, "lib");
  const cliPristine = await hasNoTs(root, "cli");
  const seeds = [...(libPristine ? LIB_SEEDS : []), ...(cliPristine ? CLI_SEEDS : [])];
  for (const seed of seeds) {
    outcomes.push(await createIfMissing(join(root, seed.path), seed.content, seed.path, dryRun));
  }

  // Seeded, user-owned: package.json keys, plus the dependency range sync keeps current.
  if (!self) {
    rangeChanged = await applyManifest(root, outcomes, dryRun);
  }

  return { outcomes, rangeChanged };
}
