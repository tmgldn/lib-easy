/**
 * The manifest writer: the package.json keys lib-easy seeds, never
 * overwriting user definitions, plus the one key sync keeps current — the
 * lib-easy devDependency range tracking the running version.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "../util/json.ts";
import type { EntryOutcome } from "./apply.ts";
import {
  ALLOWED_SCRIPTS,
  ENGINES_NODE,
  libEasyRange,
  newPackageJson,
  packageName,
  SEEDED_EXPORTS,
  SEEDED_SCRIPTS,
  seededBin,
} from "./contract.ts";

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

/** Seeds one named group of manifest keys, never overwriting user definitions. */
function seedGroup(
  pkg: Record<string, unknown>,
  key: string,
  values: Record<string, string>,
  outcomes: EntryOutcome[],
): boolean {
  const group = manifestGroup(pkg, key);
  if (group === null) {
    return false;
  }
  let changed = false;
  if (group.created) {
    changed = true;
    outcomes.push({ action: "created", target: `package.json ${key}`, reason: "missing" });
  }
  for (const [name, value] of Object.entries(values)) {
    if (!(name in group.value)) {
      group.value[name] = value;
      changed = true;
      outcomes.push({
        action: "created",
        target: `package.json ${key}.${name}`,
        reason: "missing",
      });
    }
  }
  return changed;
}

/** Seeds engines.node when the project does not pin one yet. */
function seedEngines(pkg: Record<string, unknown>, outcomes: EntryOutcome[]): boolean {
  const engines = manifestGroup(pkg, "engines");
  if (engines === null) {
    return false;
  }
  let changed = false;
  if (engines.created) {
    changed = true;
    outcomes.push({ action: "created", target: "package.json engines", reason: "missing" });
  }
  if (!("node" in engines.value)) {
    engines.value.node = ENGINES_NODE;
    changed = true;
    outcomes.push({ action: "created", target: "package.json engines.node", reason: "missing" });
  }
  return changed;
}

/** Keeps the lib-easy devDependency range current; what changed because of it. */
function updateLibEasyRange(
  pkg: Record<string, unknown>,
  outcomes: EntryOutcome[],
  dryRun: boolean,
): { changed: boolean; rangeChanged: boolean } {
  const devDependencies = manifestGroup(pkg, "devDependencies");
  if (devDependencies === null) {
    return { changed: false, rangeChanged: false };
  }
  let changed = false;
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
  if (current === range) {
    return { changed, rangeChanged: false };
  }
  devDependencies.value["lib-easy"] = range;
  changed = true;
  outcomes.push({
    action: current === undefined ? "created" : "updated",
    target: "package.json devDependencies.lib-easy",
    reason: current === undefined ? "missing" : `should be "${range}"`,
  });
  return { changed, rangeChanged: !dryRun };
}

/** Seeds the manifest keys lib-easy owns, never overwriting user definitions. */
export async function applyManifest(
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
    ["exports", SEEDED_EXPORTS],
    ["bin", seededBin(packageName(root))],
  ];
  for (const [key, values] of seeded) {
    changed = seedGroup(pkg, key, values, outcomes) || changed;
  }
  changed = seedEngines(pkg, outcomes) || changed;
  const range = updateLibEasyRange(pkg, outcomes, dryRun);
  if ((changed || range.changed) && !dryRun) {
    await writeJson(manifestPath, pkg);
  }
  return range.rangeChanged;
}
