/**
 * The config checks, in one home so `lib-easy sync` and the release flow call
 * the same functions: the npm name, the package.json shape, the README, the
 * engines range against the running node, the checkBuild tripwire, the
 * configs extending the shared lib-easy bases, the licence file, the git
 * hooks and the entrypoint invariant. These drift slowly. The moment-in-time
 * state checks (clean tree, branch, upstream, npm login) stay in the release
 * flow: a clean tree at sync time says nothing about publish time.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { type JsonFile, readJsonFile, readTextIfExists } from "../util/json.ts";
import { nodeSatisfiesRange, validateNpmName } from "../util/npm.ts";
import {
  DEFAULT_CHECK_BUILD,
  entrypointExists,
  HOOK_NAMES,
  hasNoTs,
  hooksDir,
} from "./contract.ts";

export interface PackageJsonLike {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  homepage?: string;
  files?: string[];
  keywords?: string[];
  engines?: { node?: string };
  scripts?: Record<string, string>;
  author?: string | { name?: string; email?: string; url?: string };
  exports?: unknown;
  bin?: Record<string, string>;
}

export interface SanityResult {
  errors: string[];
}

/** A README must have at least this many characters to count as real. */
export const MIN_README_LENGTH = 800;

/** The minimum number of keywords for discoverability. */
export const MIN_KEYWORDS = 7;

/** A description must have at least this many characters to count as real. */
export const MIN_DESCRIPTION_LENGTH = 10;

function fieldErrors(pkg: PackageJsonLike, readme: string | null): string[] {
  const errors: string[] = [];
  if (pkg.name === undefined) {
    errors.push("package.json should have a name");
  }
  if (pkg.files === undefined) {
    errors.push("package.json should include a files array");
  }
  if (pkg.license === undefined) {
    errors.push("package.json needs a licence");
  }
  if (pkg.homepage === undefined) {
    errors.push("package.json should have a homepage pointed to the git repo");
  }
  if (pkg.engines?.node === undefined) {
    errors.push("package.json should specify the node version it is compatible with");
  }
  if ((pkg.description?.length ?? 0) < MIN_DESCRIPTION_LENGTH) {
    errors.push(`package.json should have a short description (${MIN_DESCRIPTION_LENGTH}+ chars)`);
  }
  if (pkg.keywords === undefined || pkg.keywords.length < MIN_KEYWORDS) {
    errors.push(`package.json should have at least ${MIN_KEYWORDS} keywords`);
  }
  if (readme === null || readme.length < MIN_README_LENGTH) {
    errors.push(`project should contain a README.md (with ${MIN_README_LENGTH}+ chars)`);
  }
  return errors;
}

function scriptErrors(pkg: PackageJsonLike): string[] {
  const errors: string[] = [];
  if (pkg.scripts?.test === undefined || pkg.scripts.test.includes("no test specified")) {
    errors.push("package.json should include a test script");
  }
  if (pkg.scripts?.build === undefined) {
    errors.push("package.json should include a build script");
  }
  if (pkg.scripts?.checkBuild === undefined) {
    errors.push('package.json should include a "checkBuild" script');
  }
  if (pkg.scripts?.prepublishOnly === undefined) {
    errors.push('package.json should include a "prepublishOnly" script');
  }
  return errors;
}

export function sanityCheckPackageJson(pkg: PackageJsonLike, readme: string | null): SanityResult {
  return { errors: [...fieldErrors(pkg, readme), ...scriptErrors(pkg)] };
}

export interface Finding {
  name: string;
  ok: boolean;
  message: string;
}

function extendsInclude(value: unknown, expected: string): boolean {
  if (typeof value === "string") {
    return value === expected;
  }
  return Array.isArray(value) && value.includes(expected);
}

function configMessage(file: string, expected: string, json: JsonFile, ok: boolean): string {
  if (json.state === "missing") {
    return `${file} is missing`;
  }
  if (json.state === "invalid") {
    return `${file} is not valid JSON`;
  }
  return ok ? `${file} extends ${expected}` : `${file} must extend "${expected}"`;
}

function selfMessage(file: string): string {
  return `this is the lib-easy package itself; ${file} is the shared base`;
}

/** The checkBuild finding: present, project-specific, neither tripwire nor template default. */
function checkBuildFinding(root: string, pkg: PackageJsonLike): Finding {
  const checkBuild = pkg.scripts?.checkBuild;
  if (checkBuild === undefined) {
    return {
      name: "checkBuild",
      ok: false,
      message: 'package.json scripts must include a project-specific "checkBuild"',
    };
  }
  if (checkBuild === "exit 1") {
    return {
      name: "checkBuild",
      ok: false,
      message: 'checkBuild is still the "exit 1" tripwire; implement a project-specific check',
    };
  }
  if (checkBuild === DEFAULT_CHECK_BUILD && !existsSync(join(root, "lib", "index.test.ts"))) {
    return {
      name: "checkBuild",
      ok: false,
      message:
        "checkBuild is still the boilerplate default but lib/index.test.ts is gone; implement a project-specific check",
    };
  }
  return { name: "checkBuild", ok: true, message: `checkBuild runs "${checkBuild}"` };
}

/** The findings from the manifest itself: shape, name, engines and checkBuild. */
function manifestFindings(root: string, pkg: PackageJsonLike, readme: string | null): Finding[] {
  const findings: Finding[] = [];
  for (const error of sanityCheckPackageJson(pkg, readme).errors) {
    findings.push({ name: "package.json", ok: false, message: error });
  }
  if (typeof pkg.name === "string") {
    const validation = validateNpmName(pkg.name);
    if (!validation.valid) {
      findings.push({
        name: "name",
        ok: false,
        message: `"${pkg.name}" is not a valid npm package name: ${validation.errors.join("; ")}`,
      });
    }
  }
  const engines = pkg.engines?.node;
  if (typeof engines === "string" && !nodeSatisfiesRange(process.versions.node, engines)) {
    findings.push({
      name: "engines.node",
      ok: false,
      message: `"${engines}" excludes the running node ${process.versions.node}`,
    });
  }
  findings.push(checkBuildFinding(root, pkg));
  return findings;
}

/** The finding for the biome config extending the shared lib-easy base. */
function biomeFinding(biome: JsonFile, self: boolean): Finding {
  const ok =
    biome.state === "value" &&
    extendsInclude((biome.value as { extends?: unknown }).extends, "lib-easy/biome.json");
  return {
    name: "biome extends",
    ok: self || ok,
    message: self
      ? selfMessage("biome.json")
      : configMessage("biome.json", "lib-easy/biome.json", biome, ok),
  };
}

/** The finding for the tsconfig extending the shared lib-easy base. */
function tsconfigFinding(tsconfig: JsonFile, self: boolean): Finding {
  const ok =
    tsconfig.state === "value" &&
    (tsconfig.value as { extends?: unknown }).extends === "lib-easy/tsconfig.json";
  return {
    name: "tsconfig extends",
    ok: self || ok,
    message: self
      ? selfMessage("tsconfig.json")
      : configMessage("tsconfig.json", "lib-easy/tsconfig.json", tsconfig, ok),
  };
}

/** The licence finding: a LICENCE file, except for lib-easy itself. */
function licenceFinding(root: string, self: boolean): Finding {
  const licence = existsSync(join(root, "LICENCE")) || existsSync(join(root, "LICENSE"));
  let message = "LICENCE file present";
  if (self) {
    message = "this is the lib-easy package itself; its licence lives in package.json";
  } else if (!licence) {
    message = "project should contain a LICENCE file";
  }
  return { name: "licence", ok: self || licence, message };
}

/** The git hooks finding: every lib-easy hook installed in the hooks directory. */
function hooksFinding(root: string, self: boolean): Finding {
  const dir = hooksDir(root);
  if (dir === null) {
    return {
      name: "git hooks",
      ok: false,
      message: "no git repository, git hooks not installed",
    };
  }
  const installed = HOOK_NAMES.every((name) => existsSync(join(root, dir, name)));
  let message = "git hooks are installed";
  if (self) {
    message = "this is the lib-easy package itself; it develops from source without hooks";
  } else if (!installed) {
    message = "git hooks are not installed";
  }
  return { name: "git hooks", ok: installed || self, message };
}

/**
 * The entrypoint invariant. Pristine slots are the unstarted case: sync
 * seeds the boilerplate instead, so they are not a finding.
 */
async function entrypointFinding(root: string): Promise<Finding[]> {
  if (await entrypointExists(root)) {
    return [];
  }
  const libPristine = await hasNoTs(root, "lib");
  const cliPristine = await hasNoTs(root, "cli");
  if (libPristine && cliPristine) {
    return [];
  }
  return [
    {
      name: "entrypoint",
      ok: false,
      message:
        "no entrypoint found: the layout must keep a top-level cli/*.ts or lib/**/*.ts; regenerating boilerplate would hide the restructure",
    },
  ];
}

/**
 * Every slow-moving config finding for the project at root. An absent
 * README or LICENCE is a finding, not a regeneration: prose the user
 * removed stays removed.
 */
export async function configFindings(root: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  const manifest = await readJsonFile(join(root, "package.json"));
  const pkg = manifest.state === "value" ? (manifest.value as PackageJsonLike) : null;
  const self = pkg?.name === "lib-easy";
  const readme = await readTextIfExists(join(root, "README.md"));

  if (manifest.state === "missing") {
    findings.push({ name: "package.json", ok: false, message: "package.json is missing" });
  } else if (manifest.state === "invalid") {
    findings.push({ name: "package.json", ok: false, message: "package.json is not valid JSON" });
  } else if (pkg !== null) {
    findings.push(...manifestFindings(root, pkg, readme));
  }

  findings.push(biomeFinding(await readJsonFile(join(root, "biome.json")), self));
  findings.push(tsconfigFinding(await readJsonFile(join(root, "tsconfig.json")), self));
  findings.push(licenceFinding(root, self));
  findings.push(hooksFinding(root, self));
  findings.push(...(await entrypointFinding(root)));

  return findings;
}
