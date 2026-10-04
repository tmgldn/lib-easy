/**
 * Pure npm manifest validation, no filesystem: the package-name rules and
 * the node-version range arithmetic, both shared by the config findings
 * and the release flow.
 */

import { builtinModules } from "node:module";

export interface NameValidation {
  valid: boolean;
  errors: string[];
}

/** The longest package name npm accepts. */
const MAX_NAME_LENGTH = 214;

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
  errors.push(...validatePart(parts.at(-1) ?? "", "package"));
  if (name.length > MAX_NAME_LENGTH) {
    errors.push(`name can no longer contain more than ${MAX_NAME_LENGTH} characters`);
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
    if (bound !== null) {
      const part = node[index] ?? 0;
      if (part !== bound) {
        return part < bound ? -1 : 1;
      }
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
