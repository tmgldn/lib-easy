import { strictEqual } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { capture } from "../util/spawn.ts";
import { composeChangelog, generateChangelog } from "./changelog.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

function git(fixture: Fixture, ...args: string[]) {
  return capture("git", args, { cwd: fixture.root, env: { ...process.env, ...GIT_ENV } });
}

async function commit(fixture: Fixture, message: string): Promise<void> {
  const marker = join(fixture.root, `f${Date.now()}${Math.random()}`);
  await import("node:fs/promises").then((fs) => fs.writeFile(marker, "x"));
  git(fixture, "add", "-A");
  const result = git(fixture, "commit", "-m", message);
  if (result.status !== 0) {
    throw new Error(`commit failed: ${result.stdout}${result.stderr}`);
  }
}

describe("generateChangelog", () => {
  test("known commits and a tag produce the exact expected output", async () => {
    const fixture = await createFixture("lib-easy-changelog-");
    try {
      git(fixture, "init", "--initial-branch=main");
      await commit(fixture, "feat: add login");
      await commit(fixture, "fix(parser): handle empty input");
      await commit(
        fixture,
        "feat!: drop node 18 support\n\nBREAKING CHANGE: node 20 is the minimum",
      );
      await commit(fixture, "chore: bump deps");
      const tag = git(fixture, "tag", "v0.1.0");
      strictEqual(tag.status, 0, `${tag.stdout}${tag.stderr}`);
      await commit(fixture, "feat(api): add pagination");
      await commit(fixture, "fix: crash on save");
      await commit(fixture, "not a conventional commit");

      const content = await generateChangelog(fixture.root);
      strictEqual(
        content,
        [
          "# Changelog",
          "",
          "## Unreleased",
          "",
          "### Features",
          "",
          "- **api:** add pagination",
          "",
          "### Bug Fixes",
          "",
          "- crash on save",
          "",
        ].join("\n"),
      );
    } finally {
      await fixture.remove();
    }
  });

  test("no tag documents the whole history", async () => {
    const fixture = await createFixture("lib-easy-changelog-");
    try {
      git(fixture, "init", "--initial-branch=main");
      await commit(fixture, "feat: initial feature");
      const content = await generateChangelog(fixture.root);
      strictEqual(
        content,
        ["# Changelog", "", "## Unreleased", "", "### Features", "", "- initial feature", ""].join(
          "\n",
        ),
      );
    } finally {
      await fixture.remove();
    }
  });

  test("breaking changes since a tag are listed", async () => {
    const fixture = await createFixture("lib-easy-changelog-");
    try {
      git(fixture, "init", "--initial-branch=main");
      await commit(fixture, "feat: base");
      git(fixture, "tag", "v1.0.0");
      await commit(fixture, "feat!: change api\n\nBREAKING CHANGE: the flags moved");
      const content = await generateChangelog(fixture.root);
      strictEqual(
        content,
        [
          "# Changelog",
          "",
          "## Unreleased",
          "",
          "### Features",
          "",
          "- change api",
          "",
          "### Breaking Changes",
          "",
          "- change api: the flags moved",
          "",
        ].join("\n"),
      );
    } finally {
      await fixture.remove();
    }
  });
});

describe("composeChangelog", () => {
  test("replaces an existing unreleased section", () => {
    const existing = [
      "# Changelog",
      "",
      "## Unreleased",
      "",
      "### Features",
      "",
      "- stale",
      "",
      "## 1.0.0",
      "",
      "- old release",
      "",
    ].join("\n");
    const result = composeChangelog(existing, "### Features\n\n- fresh");
    strictEqual(
      result,
      [
        "# Changelog",
        "",
        "## Unreleased",
        "",
        "### Features",
        "",
        "- fresh",
        "",
        "## 1.0.0",
        "",
        "- old release",
        "",
      ].join("\n"),
    );
  });

  test("inserts an unreleased section after the header", () => {
    const existing = "# Changelog\n\n## 1.0.0\n\n- old release\n";
    const result = composeChangelog(existing, "### Bug Fixes\n\n- fixed");
    strictEqual(
      result,
      [
        "# Changelog",
        "",
        "## Unreleased",
        "",
        "### Bug Fixes",
        "",
        "- fixed",
        "",
        "## 1.0.0",
        "",
        "- old release",
        "",
      ].join("\n"),
    );
  });
});

describe("changelog command round-trip", () => {
  test("writes CHANGELOG.md", async () => {
    const fixture = await createFixture("lib-easy-changelog-");
    try {
      git(fixture, "init", "--initial-branch=main");
      await commit(fixture, "feat: something");
      const { runCommand } = await import("../cli/changelog.ts");
      const previousCwd = process.cwd();
      process.chdir(fixture.root);
      try {
        const code = await runCommand([]);
        strictEqual(code, 0);
      } finally {
        process.chdir(previousCwd);
      }
      const content = await readFile(fixture.path("CHANGELOG.md"), "utf8");
      strictEqual(content.includes("- something"), true);
    } finally {
      await fixture.remove();
    }
  });
});
