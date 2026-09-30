import { strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { validateNpmName } from "./npmName.ts";

describe("validateNpmName", () => {
  test("accepts valid names, including scoped ones", () => {
    strictEqual(validateNpmName("demo-lib").valid, true);
    strictEqual(validateNpmName("@scope/demo-lib").valid, true);
    strictEqual(validateNpmName("demo.lib").valid, true);
  });

  test("rejects names that npm forbids", () => {
    strictEqual(validateNpmName("").valid, false);
    strictEqual(validateNpmName(".starts-with-period").valid, false);
    strictEqual(validateNpmName("_starts-with-underscore").valid, false);
    strictEqual(validateNpmName("has spaces").valid, false);
    strictEqual(validateNpmName("Capital-Letters").valid, false);
    strictEqual(validateNpmName("with~special!chars").valid, false);
    strictEqual(validateNpmName("node_modules").valid, false);
    strictEqual(validateNpmName("favicon.ico").valid, false);
    strictEqual(validateNpmName("path").valid, false, "core module name");
  });

  test("rejects malformed scopes and more than one slash", () => {
    const scope = validateNpmName("scope/name");
    strictEqual(scope.valid, false);
    strictEqual(scope.errors.includes("the scope must start with @"), true);
    strictEqual(validateNpmName("@a/b/c").valid, false);
  });

  test("reports every error, not just the first", () => {
    const result = validateNpmName(".Capital Name");
    strictEqual(result.valid, false);
    strictEqual(result.errors.length >= 3, true);
  });

  test("names over 214 characters are rejected", () => {
    strictEqual(validateNpmName(`a${"b".repeat(214)}`).valid, false);
  });
});
