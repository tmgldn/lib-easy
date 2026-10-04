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
import { readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { join } from "node:path";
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

export interface NameValidation {
  valid: boolean;
  errors: string[];
}

const BUILTINS = new Set(builtinModules);
const SPECIAL_CHARACTERS = /[!'()*~]/;
const WHITESPACE = /\s/;
const SCOPE_PREFIX = /^@/;

function validatePart(part: string, kind: "package" | "scope"): string[] {
  const errors: string[] = [];
  if (part.length === 0) {
    errors.push(`${kind} name length must be greater than zero`);
  }
  if (part.startsWith(".")) {
    errors.push(`${kind} name cannot start with a period`);
  }
  if (part.startsWith("_")) {
    errors.push(`${kind} name cannot start with an underscore`);
  }
  if (part.trim() !== part) {
    errors.push(`${kind} name cannot contain leading or trailing spaces`);
  }
  const partLowercase = part.toLowerCase();
  if (partLowercase === "node_modules") {
    errors.push("node_modules is a blacklisted name");
  } else if (partLowercase === "favicon.ico") {
    errors.push("favicon.ico is a blacklisted name");
  }
  if (BUILTINS.has(partLowercase)) {
    errors.push(`${partLowercase} is a core module name`);
  }
  if (WHITESPACE.test(part)) {
    errors.push(`${kind} name can no longer contain spaces`);
  }
  if (partLowercase !== part) {
    errors.push(`${kind} name can no longer contain capital letters`);
  }
  if (SPECIAL_CHARACTERS.test(part)) {
    errors.push(`${kind} name can no longer contain special characters: ~'!()*`);
  }
  return errors;
}

/** Validates an npm package name, scoped (`@scope/name`) or unscoped. */
export function validateNpmName(name: string): NameValidation {
  const parts = name.split("/");
  if (parts.length > 2) {
    return { valid: false, errors: ["name can contain at most one slash (a scope)"] };
  }
  const errors: string[] = [];
  if (parts.length === 2) {
    const scope = parts[0] ?? "";
    if (!scope.startsWith("@")) {
      errors.push("the scope must start with @");
    }
    errors.push(...validatePart(scope.replace(SCOPE_PREFIX, ""), "scope"));
  }
  errors.push(...validatePart(parts[parts.length - 1] ?? "", "package"));
  if (name.length > 214) {
    errors.push("name can no longer contain more than 214 characters");
  }
  return { valid: errors.length === 0, errors };
}

const WHITESPACE_SPLIT = /\s+/;

/**
 * Whether a node version satisfies an npm range. Supports the comparator
 * forms a manifest realistically carries — exact, `>=`, `>`, `<=`, `<`, `^`,
 * `~` and `x` wildcards — space-separated as AND bounds.
 */
export function nodeSatisfiesRange(nodeVersion: string, range: string): boolean {
  return range
    .split(WHITESPACE_SPLIT)
    .filter((token) => token !== "")
    .every((token) => satisfiesComparator(nodeVersion, token));
}

const COMPARATOR = /^(>=|>|<=|<|\^|~)?v?(\d+|x|\*)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/;

function versionParts(version: string): [number, number, number] {
  const [major, minor, patch] = version.split(".");
  return [
    Number.parseInt(major ?? "0", 10) || 0,
    Number.parseInt(minor ?? "0", 10) || 0,
    Number.parseInt(patch ?? "0", 10) || 0,
  ];
}

function boundParts(match: RegExpExecArray): [number | null, number | null, number | null] {
  return [match[2], match[3], match[4]].map((part) => {
    if (part === undefined || part === "x" || part === "*") {
      return null;
    }
    return Number.parseInt(part, 10);
  }) as [number | null, number | null, number | null];
}

/** Compares node against target at the positions the target pins. */
function compareBound(
  node: [number, number, number],
  target: [number | null, number | null, number | null],
): number {
  for (const [index, bound] of target.entries()) {
    if (bound === null) {
      continue;
    }
    const part = node[index] ?? 0;
    if (part !== bound) {
      return part < bound ? -1 : 1;
    }
  }
  return 0;
}

function satisfiesComparator(nodeVersion: string, token: string): boolean {
  if (token === "*" || token === "latest") {
    return true;
  }
  const match = COMPARATOR.exec(token);
  if (match === null) {
    return false;
  }
  const operator = match[1] ?? "";
  const target = boundParts(match);
  if (target.every((part) => part === null)) {
    return true; // a bound that pins nothing accepts every version
  }
  const node = versionParts(nodeVersion);
  const comparison = compareBound(node, target);
  if (operator === "") {
    return comparison === 0;
  }
  if (operator === ">=") {
    return comparison >= 0;
  }
  if (operator === ">") {
    return comparison > 0;
  }
  if (operator === "<=") {
    return comparison <= 0;
  }
  if (operator === "<") {
    return comparison < 0;
  }
  // ^ and ~: at least the bound, and below the next breaking (^) or minor (~) version.
  if (comparison < 0) {
    return false;
  }
  const major = target[0] ?? 0;
  const minor = target[1] ?? 0;
  const upper: [number, number, number] =
    operator === "~" || major === 0 ? [major, minor + 1, 0] : [major + 1, 0, 0];
  return compareBound(node, upper) < 0;
}

export interface Finding {
  name: string;
  ok: boolean;
  message: string;
}

type JsonFile = { state: "missing" } | { state: "invalid" } | { state: "value"; value: unknown };

async function readJsonFile(path: string): Promise<JsonFile> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { state: "missing" };
  }
  try {
    return { state: "value", value: JSON.parse(text) };
  } catch {
    return { state: "invalid" };
  }
}

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

function extendsIncludes(value: unknown, expected: string): boolean {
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
    const checkBuild = pkg.scripts?.checkBuild;
    let checkBuildOk = true;
    let checkBuildMessage = "";
    if (checkBuild === undefined) {
      checkBuildOk = false;
      checkBuildMessage = 'package.json scripts must include a project-specific "checkBuild"';
    } else if (checkBuild === "exit 1") {
      checkBuildOk = false;
      checkBuildMessage =
        'checkBuild is still the "exit 1" tripwire; implement a project-specific check';
    } else if (
      checkBuild === DEFAULT_CHECK_BUILD &&
      !existsSync(join(root, "lib", "index.test.ts"))
    ) {
      checkBuildOk = false;
      checkBuildMessage =
        "checkBuild is still the boilerplate default but lib/index.test.ts is gone; implement a project-specific check";
    } else {
      checkBuildMessage = `checkBuild runs "${checkBuild}"`;
    }
    findings.push({ name: "checkBuild", ok: checkBuildOk, message: checkBuildMessage });
  }

  const biome = await readJsonFile(join(root, "biome.json"));
  const biomeOk =
    biome.state === "value" &&
    extendsIncludes((biome.value as { extends?: unknown }).extends, "lib-easy/biome.json");
  findings.push({
    name: "biome extends",
    ok: self || biomeOk,
    message: self
      ? selfMessage("biome.json")
      : configMessage("biome.json", "lib-easy/biome.json", biome, biomeOk),
  });

  const tsconfig = await readJsonFile(join(root, "tsconfig.json"));
  const tsOk =
    tsconfig.state === "value" &&
    (tsconfig.value as { extends?: unknown }).extends === "lib-easy/tsconfig.json";
  findings.push({
    name: "tsconfig extends",
    ok: self || tsOk,
    message: self
      ? selfMessage("tsconfig.json")
      : configMessage("tsconfig.json", "lib-easy/tsconfig.json", tsconfig, tsOk),
  });

  const licence = existsSync(join(root, "LICENCE")) || existsSync(join(root, "LICENSE"));
  let licenceMessage = "LICENCE file present";
  if (self) {
    licenceMessage = "this is the lib-easy package itself; its licence lives in package.json";
  } else if (!licence) {
    licenceMessage = "project should contain a LICENCE file";
  }
  findings.push({ name: "licence", ok: self || licence, message: licenceMessage });

  const dir = hooksDir(root);
  if (dir === null) {
    findings.push({
      name: "git hooks",
      ok: false,
      message: "no git repository, git hooks not installed",
    });
  } else {
    const installed = HOOK_NAMES.every((name) => existsSync(join(root, dir, name)));
    let hooksMessage = "git hooks are installed";
    if (self) {
      hooksMessage = "this is the lib-easy package itself; it develops from source without hooks";
    } else if (!installed) {
      hooksMessage = "git hooks are not installed";
    }
    findings.push({ name: "git hooks", ok: installed || self, message: hooksMessage });
  }

  // The entrypoint invariant. Pristine slots are the unstarted case: sync
  // seeds the boilerplate instead, so they are not a finding.
  if (!(await entrypointExists(root))) {
    const libPristine = await hasNoTs(root, "lib");
    const cliPristine = await hasNoTs(root, "cli");
    if (!(libPristine && cliPristine)) {
      findings.push({
        name: "entrypoint",
        ok: false,
        message:
          "no entrypoint found: the layout must keep a top-level cli/*.ts or lib/**/*.ts; regenerating boilerplate would hide the restructure",
      });
    }
  }

  return findings;
}
