import { strictEqual } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { initProject, linkSelfInto } from "../init/init.ts";
import type { ReleaseDeps } from "../release/release.ts";
import { capture } from "../util/spawn.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

/** Never touches the network: the package counts as never published. */
const offlineDeps: Partial<ReleaseDeps> = {
  resolvePublishedVersion: async () => ({ version: null }),
};

function git(fixture: Fixture, ...args: string[]) {
  return capture("git", args, { cwd: fixture.root, env: { ...process.env, ...GIT_ENV } });
}

const LONG_README = `${"# demo\n\nA demo library for the publish flow. ".repeat(30)}\n`;

async function releasableFixture(name: string): Promise<Fixture> {
  const fixture = await createFixture("lib-easy-publish-");
  await linkSelfInto(fixture.root);
  await initProject(fixture.root, { name, libEasyVersion: "0.0.1" });
  await fixture.write("README.md", LONG_README);
  await fixture.write(
    "package.json",
    `${JSON.stringify(
      {
        name,
        version: "0.1.0",
        type: "module",
        description: "A demo library for the publish flow tests",
        license: "Apache-2.0",
        homepage: "https://github.com/example/demo-lib",
        files: ["dist"],
        keywords: ["demo", "library", "test", "sample", "example", "tool", "cli"],
        engines: { node: ">=20.1.0" },
        scripts: {
          dev: "lib-easy dev",
          build: "lib-easy build",
          "check-build": "node --test lib/index.test.ts",
          test: 'node --test "lib/**/*.test.ts"',
        },
        devDependencies: { "lib-easy": "^0.0.1" },
      },
      null,
      2,
    )}\n`,
  );
  git(fixture, "init", "--initial-branch=main");
  git(fixture, "add", "-A");
  git(fixture, "commit", "-m", "feat: initial project");
  return fixture;
}

async function chdiredRun(command: () => Promise<number>, root: string): Promise<number> {
  const previous = process.cwd();
  process.chdir(root);
  try {
    return await command();
  } finally {
    process.chdir(previous);
  }
}

const openFixtures: Fixture[] = [];
after(async () => {
  for (const fixture of openFixtures) {
    await fixture.remove();
  }
});

describe("publish flow", () => {
  test("dry-run refuses to proceed when check fails", async () => {
    const fixture = await createFixture("lib-easy-publish-");
    openFixtures.push(fixture);
    await linkSelfInto(fixture.root);
    await initProject(fixture.root, { name: "publish-demo", libEasyVersion: "0.0.1" });
    await fixture.write("cli/stray.test.ts", 'import { test } from "node:test";\n');
    const { runCommand } = await import("./publish.ts");
    const code = await chdiredRun(() => runCommand(["--dry-run"]), fixture.root);
    strictEqual(code, 1);
  });

  test("dry-run refuses a dirty tree", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    await fixture.write("uncommitted.txt", "oops\n");
    const { runCommand } = await import("./publish.ts");
    const code = await chdiredRun(() => runCommand(["--dry-run"], offlineDeps), fixture.root);
    strictEqual(code, 1);
  });

  test("dry-run refuses a package.json missing its licence", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const packageJsonPath = join(fixture.root, "package.json");
    const pkg = JSON.parse(await readFile(packageJsonPath, "utf8")) as Record<string, unknown>;
    delete pkg.license;
    await fixture.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
    git(fixture, "add", "-A");
    git(fixture, "commit", "-m", "chore: drop licence");
    const { runCommand } = await import("./publish.ts");
    const code = await chdiredRun(() => runCommand(["--dry-run"], offlineDeps), fixture.root);
    strictEqual(code, 1);
  });

  test("dry-run plans the release without writing anything", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const before = await readFile(join(fixture.root, "package.json"), "utf8");
    const { runCommand } = await import("./publish.ts");
    const code = await chdiredRun(() => runCommand(["--dry-run"], offlineDeps), fixture.root);
    strictEqual(code, 0);
    const after = await readFile(join(fixture.root, "package.json"), "utf8");
    strictEqual(after, before, "dry-run must not modify package.json");
    strictEqual(existsSyncTag(fixture, "v0.1.0"), false);
  });
});

function existsSyncTag(fixture: Fixture, tag: string): boolean {
  return capture("git", ["tag", "--list", tag], { cwd: fixture.root }).stdout.trim() !== "";
}
