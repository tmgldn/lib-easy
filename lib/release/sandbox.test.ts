import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { after, describe, test } from "node:test";
import { collectCommitsSinceTag } from "../changelog/changelog.ts";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { getCommitsSinceLastTag } from "./conventional.ts";
import { MockGit, MockNpm } from "./sandbox.ts";

const fixtures: Fixture[] = [];
after(async () => {
  for (const fixture of fixtures) {
    await fixture.remove();
  }
});

describe("mock git status", () => {
  test("a clean repository reports main, level with the upstream", () => {
    const git = new MockGit({ remotes: ["origin"] });
    const status = git.capture(["--no-optional-locks", "status", "--porcelain=2", "--branch"], "/");
    strictEqual(status.status, 0);
    strictEqual(status.stdout.includes("# branch.head main"), true);
    strictEqual(status.stdout.includes("# branch.upstream origin/main"), true);
    strictEqual(status.stdout.includes("# branch.ab +0 -0"), true);
    strictEqual(
      status.stdout.split("\n").every((line) => line.startsWith("# ")),
      true,
    );
  });

  test("scriptable: dirty tree, detached head, ahead/behind, missing upstream", () => {
    const dirty = new MockGit({ dirty: true });
    strictEqual(
      dirty
        .capture(["status", "--porcelain=2", "--branch"], "/")
        .stdout.includes("? uncommitted.txt"),
      true,
    );
    const detached = new MockGit({ detachedHead: true });
    strictEqual(
      detached
        .capture(["status", "--porcelain=2", "--branch"], "/")
        .stdout.includes("# branch.head (detached)"),
      true,
    );
    const diverged = new MockGit({ remotes: ["origin"], ahead: 2, behind: 1 });
    strictEqual(
      diverged
        .capture(["status", "--porcelain=2", "--branch"], "/")
        .stdout.includes("# branch.ab +2 -1"),
      true,
    );
    const untracked = new MockGit({ remotes: ["origin"], upstream: null });
    strictEqual(
      untracked
        .capture(["status", "--porcelain=2", "--branch"], "/")
        .stdout.includes("# branch.upstream"),
      false,
    );
  });

  test("notARepo fails like git outside a repository", () => {
    const git = new MockGit({ notARepo: true });
    const status = git.capture(["status", "--porcelain=2", "--branch"], "/");
    strictEqual(status.status, 128);
    strictEqual(status.stderr.includes("not a git repository"), true);
  });

  test("remote lists the configured remotes", () => {
    strictEqual(
      new MockGit({ remotes: ["origin", "upstream"] }).capture(["remote"], "/").stdout,
      "origin\nupstream",
    );
  });
});

describe("mock git history", () => {
  test("tag --list filters by pattern", () => {
    const git = new MockGit({ tags: ["v0.1.0", "v0.10.0", "release"] });
    strictEqual(git.capture(["tag", "--list", "v*"], "/").stdout, "v0.1.0\nv0.10.0");
  });

  test("describe answers the newest tag, or fails when there is none", () => {
    const git = new MockGit({ tags: ["v0.1.0", "v0.2.0"] });
    strictEqual(git.capture(["describe", "--tags", "--abbrev=0"], "/").stdout, "v0.2.0");
    strictEqual(new MockGit().capture(["describe", "--tags", "--abbrev=0"], "/").status, 128);
  });

  test("getCommitsSinceLastTag sees only commits after the latest tag", async () => {
    const git = new MockGit();
    git.commit("feat: first feature");
    git.createTag("v0.1.0");
    git.commit("fix: repair the thing");
    git.commit("chore: tidy up");
    const commits = await getCommitsSinceLastTag("/", git);
    deepStrictEqual(
      commits.map((commit) => commit.message),
      ["chore: tidy up", "fix: repair the thing"],
    );
  });

  test("without tags every commit is included, newest first", async () => {
    const git = new MockGit({ commits: ["feat: one", "fix: two"] });
    const commits = await getCommitsSinceLastTag("/", git);
    deepStrictEqual(
      commits.map((commit) => commit.message),
      ["fix: two", "feat: one"],
    );
  });

  test("breaking footers classify as major through the real classifier", async () => {
    const git = new MockGit();
    git.commit("feat: first feature");
    git.createTag("v0.1.0");
    git.commit("fix: repair the thing\n\nBREAKING CHANGE: the api moved");
    const commits = await getCommitsSinceLastTag("/", git);
    deepStrictEqual(
      commits.map((commit) => commit.semver),
      ["major"],
    );
  });

  test("collectCommitsSinceTag reads tag and messages through the seam", async () => {
    const git = new MockGit();
    git.commit("feat: first feature");
    git.createTag("v0.1.0");
    git.commit("fix: repair the thing");
    const input = await collectCommitsSinceTag("/", git);
    strictEqual(input.tag, "v0.1.0");
    deepStrictEqual(
      input.entries.map((entry) => entry.commit.description),
      ["repair the thing"],
    );
  });
});

describe("mock git mutations", () => {
  test("commit appends and counts ahead of the upstream", async () => {
    const git = new MockGit({ remotes: ["origin"] });
    strictEqual(await git.run(["commit", "-m", "feat: add"], "/"), 0);
    deepStrictEqual(
      git.commits.map((commit) => commit.message),
      ["feat: add"],
    );
    strictEqual(
      git
        .capture(["status", "--porcelain=2", "--branch"], "/")
        .stdout.includes("# branch.ab +1 -0"),
      true,
    );
  });

  test("add clears the dirty flag", async () => {
    const git = new MockGit({ dirty: true });
    strictEqual(await git.run(["add", "-A"], "/"), 0);
    strictEqual(git.dirty, false);
  });

  test("tag -a collides like real git", async () => {
    const git = new MockGit({ tags: ["v0.1.0"] });
    const code = await git.run(["tag", "-a", "v0.1.0", "-m", "0.1.0"], "/");
    strictEqual(code, 128);
    strictEqual(
      git.capture(["tag", "-a", "v0.1.0", "-m", "0.1.0"], "/").stderr.includes("already exists"),
      true,
    );
    strictEqual(git.tags.length, 1);
  });

  test("push fails the scripted number of times, then levels the branch", async () => {
    const git = new MockGit({ remotes: ["origin"], pushesToFail: 2, ahead: 1 });
    strictEqual(await git.run(["push"], "/"), 1);
    strictEqual(await git.run(["push", "origin", "v0.1.0"], "/"), 1);
    strictEqual(await git.run(["push"], "/"), 0);
    strictEqual(
      git
        .capture(["status", "--porcelain=2", "--branch"], "/")
        .stdout.includes("# branch.ab +0 -0"),
      true,
    );
    strictEqual(await git.run(["push", "origin", "v0.1.0"], "/"), 0);
    deepStrictEqual(git.pushedTags, ["v0.1.0"]);
  });

  test("fetch is scriptable", async () => {
    strictEqual(await new MockGit().run(["fetch", "--all", "--prune"], "/"), 0);
    strictEqual(await new MockGit({ fetchFails: true }).run(["fetch", "--all", "--prune"], "/"), 1);
  });

  test("every invocation is recorded", () => {
    const git = new MockGit();
    git.capture(["tag", "--list", "v*"], "/");
    void git.run(["push"], "/");
    deepStrictEqual(git.calls, [["tag", "--list", "v*"], ["push"]]);
  });
});

describe("mock npm", () => {
  test("registry lookups answer from the version store", async () => {
    const npm = new MockNpm({ publishedVersions: { demo: "0.1.0" } });
    const deps = npm.deps("/");
    const known = await deps.resolvePublishedVersion("demo", "/");
    deepStrictEqual(known?.version, { major: 0, minor: 1, patch: 0 });
    const unknown = await deps.resolvePublishedVersion("other", "/");
    strictEqual(unknown?.version, null);
  });

  test("publish records the tarball and bumps the store", async () => {
    const fixture = await createFixture("lib-easy-sandbox-");
    fixtures.push(fixture);
    await fixture.write("package.json", `${JSON.stringify({ name: "demo", version: "0.2.0" })}\n`);
    const npm = new MockNpm({ publishedVersions: { demo: "0.1.0" } });
    const deps = npm.deps(fixture.root);
    strictEqual(await deps.npm(["publish"]), 0);
    deepStrictEqual(npm.published, [{ name: "demo", version: "0.2.0" }]);
    const after = await deps.resolvePublishedVersion("demo", fixture.root);
    deepStrictEqual(after?.version, { major: 0, minor: 2, patch: 0 });
  });

  test("a failed publish records nothing", async () => {
    const fixture = await createFixture("lib-easy-sandbox-");
    fixtures.push(fixture);
    await fixture.write("package.json", `${JSON.stringify({ name: "demo", version: "0.2.0" })}\n`);
    const npm = new MockNpm({ failPublish: true });
    const deps = npm.deps(fixture.root);
    strictEqual(await deps.npm(["publish"]), 1);
    deepStrictEqual(npm.published, []);
  });

  test("audit is scriptable clean or vulnerable", async () => {
    const clean = new MockNpm().deps("/");
    await clean.audit("/");
    const vulnerable = new MockNpm({ auditVulnerable: true }).deps("/");
    await vulnerable.audit("/").then(
      () => {
        throw new Error("audit should have failed");
      },
      (error) => {
        strictEqual(
          error instanceof Error && error.message === "npm audit reported problems",
          true,
        );
      },
    );
  });

  test("install, build and check-build succeed, check-build is scriptable", async () => {
    const npm = new MockNpm();
    const deps = npm.deps("/");
    strictEqual(await deps.npm(["install", "--engine-strict"]), 0);
    strictEqual(await deps.npm(["run", "build"]), 0);
    strictEqual(await deps.npm(["run", "check-build"]), 0);
    npm.failCheckBuild = true;
    strictEqual(await deps.npm(["run", "check-build"]), 1);
    deepStrictEqual(npm.calls, [
      ["install", "--engine-strict"],
      ["run", "build"],
      ["run", "check-build"],
      ["run", "check-build"],
    ]);
  });
});
