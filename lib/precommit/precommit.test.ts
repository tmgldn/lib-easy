import { strictEqual } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { capture } from "../util/spawn.ts";
import { runPrecommit } from "./precommit.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

// Appends "X" to every file passed as an argument.
const APPEND_COMMAND =
  "node --eval \"const fs=require('node:fs');for(const f of process.argv.slice(1))fs.appendFileSync(f,'X')\"";

function git(fixture: Fixture, ...args: string[]) {
  return capture("git", args, {
    cwd: fixture.root,
    env: { ...process.env, ...GIT_ENV, ...{ GIT_CONFIG_GLOBAL: "/dev/null" } },
  });
}

interface StagedCase {
  fixture: Fixture;
  precommit: unknown;
  files: Record<string, string>;
}

async function stagedFixture(caseData: StagedCase): Promise<Fixture> {
  const { fixture, precommit, files } = caseData;
  await fixture.write("package.json", `${JSON.stringify({ name: "demo", precommit }, null, 2)}\n`);
  for (const [path, content] of Object.entries(files)) {
    await fixture.write(path, content);
  }
  git(fixture, "init", "--initial-branch=main");
  git(fixture, "add", "-A");
  git(fixture, "commit", "-m", "feat: initial commit");
  return fixture;
}

let openFixtures: Fixture[] = [];
after(async () => {
  for (const fixture of openFixtures) {
    await fixture.remove();
  }
  openFixtures = [];
});

async function track(fixture: Fixture): Promise<Fixture> {
  openFixtures.push(fixture);
  return fixture;
}

describe("runPrecommit", () => {
  test("without a precommit config it is a no-op", async () => {
    const fixture = await track(
      await stagedFixture({
        fixture: await createFixture("lib-easy-precommit-"),
        precommit: undefined,
        files: { "a.txt": "one\n" },
      }),
    );
    try {
      git(fixture, "add", "a.txt");
      strictEqual(await runPrecommit(fixture.root), 0);
    } finally {
      await fixture.remove();
    }
  });

  test("runs commands on matching staged files and re-stages fixes", async () => {
    const fixture = await track(
      await stagedFixture({
        fixture: await createFixture("lib-easy-precommit-"),
        precommit: [["*.txt", APPEND_COMMAND]],
        files: { "a.txt": "one\n", "b.md": "two\n" },
      }),
    );
    try {
      await fixture.write("a.txt", "one\nchanged\n");
      await fixture.write("b.md", "two\nchanged\n");
      git(fixture, "add", "a.txt", "b.md");
      strictEqual(await runPrecommit(fixture.root), 0);
      strictEqual(await readFile(join(fixture.root, "a.txt"), "utf8"), "one\nchanged\nX");
      strictEqual(await readFile(join(fixture.root, "b.md"), "utf8"), "two\nchanged\n");
      const status = git(fixture, "status", "--porcelain").stdout;
      strictEqual(status.includes("M  a.txt"), true, status);
      strictEqual(status.includes("M  b.md"), true, status);
    } finally {
      await fixture.remove();
    }
  });

  test("a failing command fails the hook", async () => {
    const fixture = await track(
      await stagedFixture({
        fixture: await createFixture("lib-easy-precommit-"),
        precommit: [["*.txt", 'node --eval "process.exit(3)"']],
        files: { "a.txt": "one\n" },
      }),
    );
    try {
      await fixture.write("a.txt", "one\nchanged\n");
      git(fixture, "add", "a.txt");
      strictEqual(await runPrecommit(fixture.root), 1);
    } finally {
      await fixture.remove();
    }
  });

  test("a malformed config fails with a message", async () => {
    const fixture = await track(
      await stagedFixture({
        fixture: await createFixture("lib-easy-precommit-"),
        precommit: [["*.txt"]],
        files: { "a.txt": "one\n" },
      }),
    );
    try {
      git(fixture, "add", "a.txt");
      strictEqual(await runPrecommit(fixture.root), 1);
    } finally {
      await fixture.remove();
    }
  });

  test("nothing staged is a clean success", async () => {
    const fixture = await track(
      await stagedFixture({
        fixture: await createFixture("lib-easy-precommit-"),
        precommit: [["*.txt", APPEND_COMMAND]],
        files: { "a.txt": "one\n" },
      }),
    );
    try {
      strictEqual(await runPrecommit(fixture.root), 0);
    } finally {
      await fixture.remove();
    }
  });
});
