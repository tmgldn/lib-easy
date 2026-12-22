import { deepStrictEqual, rejects } from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveBadges, toCamelCase, toScreamingSnake } from "./badges.ts";

const deps = { version: "1.2.3", pkgJson: { license: "MIT", dependencies: { a: "1" } } };

function fixture(config?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "le-badges-"));
  mkdirSync(join(dir, "docs"), { recursive: true });
  if (config !== undefined) {
    writeFileSync(join(dir, "docs/badges.config.ts"), config);
  }
  return dir;
}

async function inFixture(dir: string, fn: () => Promise<void>): Promise<void> {
  const previous = process.cwd();
  try {
    process.chdir(dir);
    await fn();
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
}

const isExpectedError = (error: unknown) =>
  typeof error === "object" && error !== null && error.constructor.name === "ExpectedError";

test("toCamelCase and toScreamingSnake round-trip placeholder keys", () => {
  deepStrictEqual(toCamelCase("NPM"), "npm");
  deepStrictEqual(toCamelCase("LICENCE_NAME"), "licenceName");
  deepStrictEqual(toCamelCase("MY_AWESOME_BADGE"), "myAwesomeBadge");
  deepStrictEqual(toScreamingSnake("npm"), "NPM");
  deepStrictEqual(toScreamingSnake("licenceName"), "LICENCE_NAME");
  deepStrictEqual(toScreamingSnake("myAwesomeBadge"), "MY_AWESOME_BADGE");
});

test("built-in badges resolve with camelCase keys and pretty labels", async () => {
  const dir = fixture();
  await inFixture(dir, async () => {
    // no coverage/size keys: no measurement may run (this directory has no src/ or lockfile)
    const resolved = await resolveBadges(
      "DYN_BADGE_NPM_DYN DYN_BADGE_TYPES_DYN DYN_BADGE_LICENCE_DYN",
      deps,
    );
    deepStrictEqual(resolved.get("npm"), { value: "v1.2.3", label: "npm", altPrefix: "npm" });
    deepStrictEqual(resolved.get("types"), {
      value: "typescript",
      label: "types",
      altPrefix: "types",
    });
    deepStrictEqual(resolved.get("licence"), { value: "MIT", label: "", altPrefix: "license" });
  });
});

test("custom badges match config keys via camelCase conversion", async () => {
  const dir = fixture(
    "export default { answer: () => '42', myBadge: { resolve: () => 'big', label: 'xl', alt: 'size' } };\n",
  );
  await inFixture(dir, async () => {
    const resolved = await resolveBadges("DYN_BADGE_ANSWER_DYN DYN_BADGE_MY_BADGE_DYN", deps);
    deepStrictEqual(resolved.get("answer"), { value: "42", label: "answer", altPrefix: "answer" });
    deepStrictEqual(resolved.get("myBadge"), { value: "big", label: "xl", altPrefix: "size" });
  });
});

test("SCREAMING_SNAKE config keys are rejected: keys map from placeholders by conversion", async () => {
  const dir = fixture("export default { MY_BADGE: () => '42' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_MY_BADGE_DYN", deps), isExpectedError);
  });
});

test("snake_case config keys are rejected too", async () => {
  const dir = fixture("export default { my_badge: () => '42' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_MY_BADGE_DYN", deps), isExpectedError);
  });
});

test("built-in keys are reserved in the project config", async () => {
  const dir = fixture("export default { npm: () => 'custom' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_NPM_DYN", deps), isExpectedError);
  });
});

test("unknown keys and empty values throw guided errors", async () => {
  const dir = fixture("export default { empty: () => '' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_UNKNOWN_DYN", deps), isExpectedError);
    await rejects(() => resolveBadges("DYN_BADGE_EMPTY_DYN", deps), isExpectedError);
  });
});
