import { deepStrictEqual, rejects } from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveBadges, toCamelCase, toScreamingSnake } from "./badges.ts";

function fixture(config?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "le-badges-"));
  mkdirSync(join(dir, "docs"), { recursive: true });
  if (config !== undefined) {
    writeFileSync(join(dir, "docs/badges.config.mts"), config);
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

test("all badges resolve exclusively from project config, including conventional keys", async () => {
  const dir = fixture("export default { npm: () => 'custom', types: () => 'native' };\n");
  await inFixture(dir, async () => {
    const resolved = await resolveBadges("DYN_BADGE_NPM_DYN DYN_BADGE_TYPES_DYN");
    deepStrictEqual(resolved.get("npm"), {
      value: "custom",
      label: "npm",
      altPrefix: "npm",
    });
    deepStrictEqual(resolved.get("types"), {
      value: "native",
      label: "types",
      altPrefix: "types",
    });
  });
});

test("custom badges match config keys and support generic colours", async () => {
  const dir = fixture(
    "export default { answer: () => '42', myBadge: { resolve: () => 'big', label: 'xl', alt: 'size', colour: (value) => value === 'big' ? '#123456' : '#ffffff' } };\n",
  );
  await inFixture(dir, async () => {
    const resolved = await resolveBadges("DYN_BADGE_ANSWER_DYN DYN_BADGE_MY_BADGE_DYN");
    deepStrictEqual(resolved.get("answer"), { value: "42", label: "answer", altPrefix: "answer" });
    deepStrictEqual(resolved.get("myBadge"), {
      value: "big",
      label: "xl",
      altPrefix: "size",
      colour: "#123456",
    });
  });
});

test("resolvers receive no context argument", async () => {
  const dir = fixture(
    "export default { arity: function () { return String(arguments.length); } };\n",
  );
  await inFixture(dir, async () => {
    const resolved = await resolveBadges("DYN_BADGE_ARITY_DYN");
    deepStrictEqual(resolved.get("arity")?.value, "0");
  });
});

test("a missing config provides no implicit badges", async () => {
  const dir = fixture();
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_NPM_DYN"), isExpectedError);
  });
});

test("SCREAMING_SNAKE config keys are rejected: keys map from placeholders by conversion", async () => {
  const dir = fixture("export default { MY_BADGE: () => '42' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_MY_BADGE_DYN"), isExpectedError);
  });
});

test("snake_case config keys are rejected too", async () => {
  const dir = fixture("export default { my_badge: () => '42' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_MY_BADGE_DYN"), isExpectedError);
  });
});

test("unknown keys and empty values throw guided errors", async () => {
  const dir = fixture("export default { empty: () => '' };\n");
  await inFixture(dir, async () => {
    await rejects(() => resolveBadges("DYN_BADGE_UNKNOWN_DYN"), isExpectedError);
    await rejects(() => resolveBadges("DYN_BADGE_EMPTY_DYN"), isExpectedError);
  });
});
