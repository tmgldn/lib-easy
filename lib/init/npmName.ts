/**
 * npm package name validation, absorbing pub-time's `.scripts/lib/npmName.ts`:
 * the npm naming rules, applied per part so scoped names work.
 */

import { builtinModules } from "node:module";

const BUILTINS = new Set(builtinModules);
const SPECIAL_CHARACTERS = /[!'()*~]/;
const WHITESPACE = /\s/;
const SCOPE_PREFIX = /^@/;

export interface NameValidation {
  valid: boolean;
  errors: string[];
}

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
