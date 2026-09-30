import { strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { globToRegex, shellEscape } from "./glob.ts";

describe("globToRegex", () => {
  test("plain wildcard matches at the root and in subdirectories", () => {
    const regex = globToRegex("**/*.ts");
    strictEqual(regex.test("a.ts"), true);
    strictEqual(regex.test("lib/a.ts"), true);
    strictEqual(regex.test("lib/sub/a.ts"), true);
    strictEqual(regex.test("a.tsx"), false);
  });

  test("single star does not cross directory boundaries", () => {
    const regex = globToRegex("lib/*.ts");
    strictEqual(regex.test("lib/a.ts"), true);
    strictEqual(regex.test("lib/sub/a.ts"), false);
  });

  test("globstar matches everything", () => {
    strictEqual(globToRegex("**").test("a/b/c.txt"), true);
    strictEqual(globToRegex("**").test("a"), true);
  });

  test("brace sets match alternatives", () => {
    const regex = globToRegex("**/*.{ts,js}");
    strictEqual(regex.test("a.ts"), true);
    strictEqual(regex.test("a.js"), true);
    strictEqual(regex.test("a.mjs"), false);
  });

  test("regex metacharacters in globs are literal", () => {
    const regex = globToRegex("**/a.b+c.txt");
    strictEqual(regex.test("a.b+c.txt"), true);
    strictEqual(regex.test("axbyc.txt"), false);
  });

  test("exact names only match exactly", () => {
    const regex = globToRegex("**/package.json");
    strictEqual(regex.test("package.json"), true);
    strictEqual(regex.test("lib/package.json"), true);
    strictEqual(regex.test("package.json5"), false);
  });
});

describe("shellEscape", () => {
  test("safe words are untouched", () => {
    strictEqual(shellEscape("a-b_c=d"), "a-b_c=d");
    strictEqual(shellEscape("lib/a-ts"), "lib/a-ts");
  });

  test("spaces and specials are single-quoted", () => {
    strictEqual(shellEscape("a b.ts"), "'a b.ts'");
    strictEqual(shellEscape("(x)"), "'(x)'");
  });

  test("embedded single quotes are escaped POSIX-style", () => {
    strictEqual(shellEscape("it's.ts"), "'it'\\''s.ts'");
  });
});
