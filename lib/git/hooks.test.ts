import { strictEqual } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { initProject, linkSelfInto } from "../init/init.ts";
import { capture } from "../util/spawn.ts";
import { HOOK_NAMES, HOOKS_DIR, installHooks, readHooksPath } from "./hooks.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
  HOME: "/tmp/lib-easy-git-home",
};

function git(fixture: Fixture, ...args: string[]) {
  return capture("git", args, { cwd: fixture.root, env: { ...process.env, ...GIT_ENV } });
}

async function setupProject(): Promise<Fixture> {
  const fixture = await createFixture("lib-easy-hooks-");
  await linkSelfInto(fixture.root);
  await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
  await mkdir("/tmp/lib-easy-git-home", { recursive: true });
  const init = git(fixture, "init", "--initial-branch=main");
  if (init.status !== 0) {
    git(fixture, "init");
  }
  git(fixture, "add", "-A");
  await installHooks(fixture.root);
  return fixture;
}

let openFixture: Fixture | null = null;
after(async () => {
  await openFixture?.remove();
});

describe("installHooks", () => {
  test("writes executable hooks and sets core.hooksPath", async () => {
    const fixture = await setupProject();
    openFixture = fixture;
    strictEqual(readHooksPath(fixture.root), HOOKS_DIR);
    for (const name of HOOK_NAMES) {
      const hookPath = join(fixture.root, HOOKS_DIR, name);
      strictEqual(existsSync(hookPath), true);
      await access(hookPath);
    }
  });

  test("rejects a commit with a bad message", async () => {
    const fixture = await setupProject();
    try {
      const commit = git(fixture, "commit", "-m", "this is not conventional");
      strictEqual(commit.status === 0, false);
      strictEqual(`${commit.stderr}`.includes("rejected"), true);
    } finally {
      await fixture.remove();
    }
  });

  test("accepts a commit with a conventional message", async () => {
    const fixture = await setupProject();
    try {
      const commit = git(fixture, "commit", "-m", "feat: initial project");
      strictEqual(commit.status, 0, `${commit.stdout}${commit.stderr}`);
    } finally {
      await fixture.remove();
    }
  });

  test("pre-commit runs the staged-file pipeline on commit", async () => {
    const fixture = await setupProject();
    try {
      const packageJsonPath = join(fixture.root, "package.json");
      const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8")) as Record<
        string,
        unknown
      >;
      packageJson.precommit = [
        [
          "lib/**",
          "node --eval \"const fs=require('node:fs');fs.writeFileSync('marker.txt','ran')\"",
        ],
      ];
      await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
      const commit = git(fixture, "commit", "-m", "feat: initial project");
      strictEqual(commit.status, 0, `${commit.stdout}${commit.stderr}`);
      strictEqual(existsSync(join(fixture.root, "marker.txt")), true);
    } finally {
      await fixture.remove();
    }
  });

  test("pre-push runs check and rejects a push when check fails", async () => {
    const fixture = await setupProject();
    try {
      const commit = git(fixture, "commit", "-m", "feat: initial project");
      strictEqual(commit.status, 0, `${commit.stdout}${commit.stderr}`);

      const remotePath = `${fixture.root}-remote.git`;
      const bare = capture("git", ["init", "--bare", remotePath], {
        env: { ...process.env, ...GIT_ENV },
      });
      strictEqual(bare.status, 0, `${bare.stdout}${bare.stderr}`);

      // Break the layout so check fails.
      await fixture.write("cli/broken.test.ts", 'import { test } from "node:test";\n');

      const remote = git(fixture, "remote", "add", "origin", remotePath);
      strictEqual(remote.status, 0, `${remote.stdout}${remote.stderr}`);
      const push = git(fixture, "push", "origin", "HEAD:main");
      strictEqual(push.status === 0, false, "push should have been rejected");
      const output = `${push.stdout}${push.stderr}`;
      strictEqual(output.includes("pre-push"), true, output);
    } finally {
      await fixture.remove();
      const remotePath = `${fixture.root}-remote.git`;
      await rm(remotePath, { recursive: true, force: true });
    }
  });

  test("pre-push allows a push when check passes", async () => {
    const fixture = await setupProject();
    const remotePath = `${fixture.root}-remote.git`;
    try {
      const commit = git(fixture, "commit", "-m", "feat: initial project");
      strictEqual(commit.status, 0, `${commit.stdout}${commit.stderr}`);
      const bare = capture("git", ["init", "--bare", remotePath], {
        env: { ...process.env, ...GIT_ENV },
      });
      strictEqual(bare.status, 0, `${bare.stdout}${bare.stderr}`);
      git(fixture, "remote", "add", "origin", remotePath);
      const push = git(fixture, "push", "origin", "HEAD:main");
      strictEqual(push.status, 0, `${push.stdout}${push.stderr}`);
    } finally {
      await fixture.remove();
      await rm(remotePath, { recursive: true, force: true });
    }
  });
});
