import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOOK_NAMES, HOOKS_DIR, readHooksPath } from "../git/hooks.ts";
import { installedLibEasyVersion, pendingMigrations } from "../upgrade/migrations.ts";
import { libEasyVersion } from "../util/self.ts";

export interface DoctorFinding {
  name: string;
  ok: boolean;
  message: string;
}

function readJson(path: string): unknown {
  if (!existsSync(path)) {
    return null;
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

function extendsLibEasyBiome(config: unknown): boolean {
  if (typeof config !== "object" || config === null) {
    return false;
  }
  const extendsList = (config as { extends?: unknown }).extends;
  if (typeof extendsList === "string") {
    return extendsList === "lib-easy/biome.json";
  }
  return Array.isArray(extendsList) && extendsList.includes("lib-easy/biome.json");
}

function extendsLibEasyTsConfig(config: unknown): boolean {
  return (
    typeof config === "object" &&
    config !== null &&
    (config as { extends?: unknown }).extends === "lib-easy/tsconfig.json"
  );
}

function configMessage(file: string, expected: string, config: unknown, ok: boolean): string {
  if (config === null) {
    return `${file} is missing`;
  }
  return ok ? `${file} extends ${expected}` : `${file} must extend "${expected}"`;
}

function checkBuildMessage(checkBuild: unknown): string {
  if (typeof checkBuild === "string" && checkBuild !== "exit 1") {
    return `check-build runs "${checkBuild}"`;
  }
  if (checkBuild === undefined) {
    return 'package.json scripts must include a project-specific "check-build"';
  }
  return 'check-build is still the "exit 1" tripwire; implement a project-specific check';
}

function hooksMessage(hooksPath: string | null, hooksInstalled: boolean, self: boolean): string {
  if (hooksInstalled) {
    return `core.hooksPath points at ${HOOKS_DIR} with generated hooks`;
  }
  if (self) {
    return "this is the lib-easy package itself; it develops from source without hooks";
  }
  if (hooksPath === null) {
    return "core.hooksPath is not set; run `lib-easy init` or reinstall hooks";
  }
  return `core.hooksPath is "${hooksPath}", expected "${HOOKS_DIR}"`;
}

/**
 * Sanity checks everything: configs actually extend lib-easy's, check-build is
 * not the tripwire, and git hooks are installed via core.hooksPath.
 */
export async function diagnose(root: string): Promise<DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  const packageJson = readJson(join(root, "package.json")) as {
    name?: string;
    scripts?: Record<string, unknown>;
  } | null;
  const self = packageJson?.name === "lib-easy";

  const biomeConfig = readJson(join(root, "biome.json"));
  const biomeOk = biomeConfig !== null && extendsLibEasyBiome(biomeConfig);
  findings.push({
    name: "biome extends",
    ok: self || biomeOk,
    message: self
      ? "this is the lib-easy package itself; biome.json is the shared base"
      : configMessage("biome.json", "lib-easy/biome.json", biomeConfig, biomeOk),
  });

  const tsConfig = readJson(join(root, "tsconfig.json"));
  const tsOk = tsConfig !== null && extendsLibEasyTsConfig(tsConfig);
  findings.push({
    name: "tsconfig extends",
    ok: self || tsOk,
    message: self
      ? "this is the lib-easy package itself; tsconfig.json is the shared base"
      : configMessage("tsconfig.json", "lib-easy/tsconfig.json", tsConfig, tsOk),
  });

  const checkBuild = packageJson?.scripts?.["check-build"];
  findings.push({
    name: "check-build",
    ok: typeof checkBuild === "string" && checkBuild !== "exit 1",
    message: checkBuildMessage(checkBuild),
  });

  const hooksPath = readHooksPath(root);
  const hooksInstalled =
    hooksPath === HOOKS_DIR && HOOK_NAMES.every((name) => existsSync(join(root, HOOKS_DIR, name)));
  findings.push({
    name: "git hooks",
    ok: hooksInstalled || self,
    message: hooksMessage(hooksPath, hooksInstalled, self),
  });

  const installed = await installedLibEasyVersion(root);
  const pending = installed === null ? [] : await pendingMigrations(installed, libEasyVersion());
  findings.push({
    name: "migrations",
    ok: true,
    message:
      pending.length === 0
        ? "no pending migrations"
        : `${pending.length} pending migration(s): ${pending
            .map((migration) => `${migration.version} (${migration.description})`)
            .join("; ")}; run \`lib-easy upgrade\``,
  });

  return findings;
}
