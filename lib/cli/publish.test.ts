import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { initProject, linkSelfInto } from "../init/init.ts";
import type { ReleaseDeps } from "../release/release.ts";
import { MockGit, MockNpm } from "../release/sandbox.ts";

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
        version: "0.0.9",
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
  return fixture;
}

/** A releasable history: one unreleased commit on main, no remote. */
function releasableGit(): MockGit {
  return new MockGit({ commits: ["feat: initial project"] });
}

/** A registry that already knows the package at 0.0.1. */
function registry(name: string): MockNpm {
  return new MockNpm({ publishedVersions: { [name]: "0.0.1" } });
}

/** The sandbox wired into the release flow's dependency seam. */
function sandboxDeps(
  fixture: Fixture,
  git: MockGit,
  npm: MockNpm,
  answer = "y",
): Partial<ReleaseDeps> {
  return { ...npm.deps(fixture.root), git, ask: async () => answer };
}

/** Runs `lib-easy publish` from the fixture root, like the real CLI would. */
async function runPublish(
  fixture: Fixture,
  args: string[],
  deps: Partial<ReleaseDeps>,
): Promise<number> {
  const { runCommand } = await import("./publish.ts");
  const previous = process.cwd();
  process.chdir(fixture.root);
  try {
    return await runCommand(args, deps);
  } finally {
    process.chdir(previous);
  }
}

async function packageVersion(fixture: Fixture): Promise<string> {
  const pkg = JSON.parse(await readFile(`${fixture.root}/package.json`, "utf8")) as {
    version: string;
  };
  return pkg.version;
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
    const code = await runPublish(fixture, ["--dry-run"], {});
    strictEqual(code, 1);
  });

  test("dry-run refuses a dirty tree", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = new MockGit({ commits: ["feat: initial project"], dirty: true });
    const code = await runPublish(
      fixture,
      ["--dry-run"],
      sandboxDeps(fixture, git, registry("publish-demo")),
    );
    strictEqual(code, 1);
  });

  test("dry-run refuses a package.json missing its licence", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const pkg = JSON.parse(await readFile(`${fixture.root}/package.json`, "utf8")) as Record<
      string,
      unknown
    >;
    delete pkg.license;
    await fixture.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
    const git = releasableGit();
    const code = await runPublish(
      fixture,
      ["--dry-run"],
      sandboxDeps(fixture, git, registry("publish-demo")),
    );
    strictEqual(code, 1);
  });

  test("dry-run plans the release without writing anything", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const before = await readFile(`${fixture.root}/package.json`, "utf8");
    const git = releasableGit();
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, ["--dry-run"], sandboxDeps(fixture, git, npm));
    strictEqual(code, 0);
    strictEqual(await readFile(`${fixture.root}/package.json`, "utf8"), before);
    deepStrictEqual(git.tags, []);
    deepStrictEqual(npm.calls, []);
  });

  test("simulated deploy: bump, changelog, commit, tag and publish", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = releasableGit();
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, [], sandboxDeps(fixture, git, npm));
    strictEqual(code, 0);

    // The version was bumped in package.json.
    strictEqual(await packageVersion(fixture), "0.1.0");

    // The changelog has a release section for the new version.
    const changelog = await readFile(`${fixture.root}/CHANGELOG.md`, "utf8");
    strictEqual(changelog.includes("## v0.1.0"), true, changelog);

    // The release commit and tag exist.
    deepStrictEqual(git.commits.at(-1)?.message, "ci: release v0.1.0");
    deepStrictEqual(git.tags, ["v0.1.0"]);

    // The git traffic was exactly the surface the flow talks to.
    deepStrictEqual(git.calls, [
      ["--no-optional-locks", "status", "--porcelain=2", "--branch"],
      ["remote"],
      ["tag", "--list", "v*"],
      ["--no-pager", "log", "--pretty=format:%H%x1f%B%x1e"],
      ["describe", "--tags", "--abbrev=0"],
      ["log", "--pretty=format:%B%x01", "HEAD"],
      ["add", "-A"],
      ["commit", "-m", "ci: release v0.1.0"],
      ["tag", "-a", "v0.1.0", "-m", "0.1.0"],
    ]);

    // The npm steps ran in order: reinstall, build, check-build, publish.
    deepStrictEqual(npm.calls, [
      ["install", "--engine-strict"],
      ["run", "build"],
      ["run", "check-build"],
      ["publish"],
    ]);

    // The registry store bumped to the published version.
    deepStrictEqual(npm.published, [{ name: "publish-demo", version: "0.1.0" }]);
    deepStrictEqual(npm.publishedVersions.get("publish-demo"), "0.1.0");
  });

  test("simulated deploy: declining the confirmation leaves nothing behind", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = releasableGit();
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, [], sandboxDeps(fixture, git, npm, "n"));
    strictEqual(code, 1);
    strictEqual(await packageVersion(fixture), "0.0.9");
    strictEqual(existsSync(`${fixture.root}/CHANGELOG.md`), false);
    deepStrictEqual(git.tags, []);
    deepStrictEqual(npm.calls, []);
  });

  test("simulated deploy: --no-publish stops after the tag", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = releasableGit();
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, ["--no-publish"], sandboxDeps(fixture, git, npm));
    strictEqual(code, 0);
    strictEqual(
      npm.calls.some((call) => call[0] === "publish"),
      false,
    );
    deepStrictEqual(git.tags, ["v0.1.0"]);
    deepStrictEqual(npm.published, []);
  });

  test("simulated deploy: a failed publish exits nonzero after the tag", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = releasableGit();
    const npm = registry("publish-demo");
    npm.failPublish = true;
    const code = await runPublish(fixture, [], sandboxDeps(fixture, git, npm));
    strictEqual(code, 1);
    // The commit and tag happened before the publish step.
    deepStrictEqual(git.tags, ["v0.1.0"]);
    deepStrictEqual(npm.published, []);
  });

  test("simulated deploy: a second release infers from the published store", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = releasableGit();
    const npm = registry("publish-demo");
    const deps = sandboxDeps(fixture, git, npm);
    const first = await runPublish(fixture, [], deps);
    strictEqual(first, 0);
    deepStrictEqual(npm.publishedVersions.get("publish-demo"), "0.1.0");

    // A new feature lands after the release. The mocked `npm install` does not
    // restore node_modules, so link lib-easy back in for the next check.
    await linkSelfInto(fixture.root);
    git.commit("feat: add another feature");
    const second = await runPublish(fixture, [], deps);
    strictEqual(second, 0);

    // The registry had 0.1.0, so the new release is 0.2.0.
    strictEqual(await packageVersion(fixture), "0.2.0");
    deepStrictEqual(git.tags, ["v0.1.0", "v0.2.0"]);
    deepStrictEqual(npm.published, [
      { name: "publish-demo", version: "0.1.0" },
      { name: "publish-demo", version: "0.2.0" },
    ]);
    deepStrictEqual(npm.publishedVersions.get("publish-demo"), "0.2.0");
    const changelog = await readFile(`${fixture.root}/CHANGELOG.md`, "utf8");
    strictEqual(changelog.includes("## v0.1.0"), true, changelog);
    strictEqual(changelog.includes("## v0.2.0"), true, changelog);
  });

  test("scripted git: refuses a main with no upstream", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = new MockGit({
      remotes: ["origin"],
      upstream: null,
      commits: ["feat: initial project"],
    });
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, ["--dry-run"], sandboxDeps(fixture, git, npm));
    strictEqual(code, 1);
  });

  test("scripted git: refuses a main that is ahead of the remote", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = new MockGit({
      remotes: ["origin"],
      ahead: 1,
      commits: ["feat: initial project"],
    });
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, ["--dry-run"], sandboxDeps(fixture, git, npm));
    strictEqual(code, 1);
  });

  test("scripted git: a failed fetch stops the release before any mutation", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = new MockGit({
      remotes: ["origin"],
      fetchFails: true,
      commits: ["feat: initial project"],
    });
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, [], sandboxDeps(fixture, git, npm));
    strictEqual(code, 1);
    strictEqual(await packageVersion(fixture), "0.0.9");
    deepStrictEqual(git.tags, []);
    deepStrictEqual(npm.calls, []);
  });

  test("scripted git: a failed push exits nonzero after the tag", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = new MockGit({
      remotes: ["origin"],
      pushesToFail: 1,
      commits: ["feat: initial project"],
    });
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, [], sandboxDeps(fixture, git, npm));
    strictEqual(code, 1);
    deepStrictEqual(git.tags, ["v0.1.0"]);
    deepStrictEqual(npm.published, []);
  });

  test("scripted git: a tag collision aborts the release", async () => {
    const fixture = await releasableFixture("publish-demo");
    openFixtures.push(fixture);
    const git = new MockGit();
    git.commit("feat: initial project");
    git.createTag("v0.1.0");
    git.commit("fix: follow up");
    const npm = registry("publish-demo");
    const code = await runPublish(fixture, [], sandboxDeps(fixture, git, npm));
    // 0.0.1 => 0.1.0 needs the v0.1.0 tag, which already exists; the release
    // commit lands before the colliding tag step.
    strictEqual(code, 1);
    deepStrictEqual(git.tags, ["v0.1.0"]);
    deepStrictEqual(
      git.commits.map((commit) => commit.message),
      ["feat: initial project", "fix: follow up", "ci: release v0.1.0"],
    );
    deepStrictEqual(npm.published, []);
  });
});
