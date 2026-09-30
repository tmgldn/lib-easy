import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOOK_NAMES, HOOKS_DIR, readHooksPath } from "../git/hooks.ts";
import { libEasyRoot } from "../init/init.ts";
import { installedLibEasyVersion, pendingCodemods } from "../upgrade/codemods.ts";

function runningLibEasyVersion(): string {
  const manifest = readFileSync(join(libEasyRoot(), "package.json"), "utf8");
  return (JSON.parse(manifest) as { version?: string }).version ?? "0.0.0";
}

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
  if (typeof config !== "object" || config === null) {
    return false;
  }
  return (config as { extends?: unknown }).extends === "lib-easy/tsconfig.json";
}

function biomeMessage(config: unknown): string {
  if (config === null) {
    return "biome.json is missing";
  }
  if (extendsLibEasyBiome(config)) {
    return "biome.json extends lib-easy/biome.json";
  }
  return 'biome.json must extend "lib-easy/biome.json"';
}

function tsConfigMessage(config: unknown): string {
  if (config === null) {
    return "tsconfig.json is missing";
  }
  if (extendsLibEasyTsConfig(config)) {
    return "tsconfig.json extends lib-easy/tsconfig.json";
  }
  return 'tsconfig.json must extend "lib-easy/tsconfig.json"';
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

function hooksMessage(hooksPath: string | null, hooksInstalled: boolean): string {
  if (hooksInstalled) {
    return `core.hooksPath points at ${HOOKS_DIR} with generated hooks`;
  }
  if (hooksPath === null) {
    return "core.hooksPath is not set; run `lib-easy init` or reinstall hooks";
  }
  return `core.hooksPath is "${hooksPath}", expected "${HOOKS_DIR}"`;
}

function isLibEasyItself(root: string): boolean {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) {
    return false;
  }
  const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
  return parsed.name === "lib-easy";
}

/**
 * Sanity checks everything: configs actually extend lib-easy's, check-build is
 * not the tripwire, and git hooks are installed via core.hooksPath.
 */
export async function diagnose(root: string): Promise<DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  const self = isLibEasyItself(root);

  const biomeConfig = readJson(join(root, "biome.json"));
  findings.push({
    name: "biome extends",
    ok: self || (biomeConfig !== null && extendsLibEasyBiome(biomeConfig)),
    message: self
      ? "this is the lib-easy package itself; biome.json is the shared base"
      : biomeMessage(biomeConfig),
  });

  const tsConfig = readJson(join(root, "tsconfig.json"));
  findings.push({
    name: "tsconfig extends",
    ok: self || (tsConfig !== null && extendsLibEasyTsConfig(tsConfig)),
    message: self
      ? "this is the lib-easy package itself; tsconfig.json is the shared base"
      : tsConfigMessage(tsConfig),
  });

  const packageJson = readJson(join(root, "package.json")) as {
    scripts?: Record<string, unknown>;
  } | null;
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
    ok: hooksInstalled,
    message: hooksMessage(hooksPath, hooksInstalled),
  });

  const installed = await installedLibEasyVersion(root);
  const running = runningLibEasyVersion();
  const pending = installed === null ? [] : pendingCodemods(installed, running);
  findings.push({
    name: "migrations",
    ok: true,
    message:
      pending.length === 0
        ? "no pending migrations"
        : `${pending.length} pending migration(s): ${pending
            .map((codemod) => `${codemod.version} (${codemod.description})`)
            .join("; ")}; run \`lib-easy upgrade\``,
  });

  return findings;
}
