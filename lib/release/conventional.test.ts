import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { capture } from "../util/spawn.ts";
import {
  buildRelease,
  getCommitsSinceLastTag,
  latestVersionTag,
  type ReleaseCommit,
  renderReleaseMarkdown,
} from "./conventional.ts";
import { NEW_VERSION, type Version } from "./version.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

describe("latestVersionTag", () => {
  test("picks the highest semver tag and ignores non-semver tags", () => {
    deepStrictEqual(latestVersionTag(["v0.1.0", "v0.10.0", "v0.9.0", "release", "v1.2"]), {
      major: 0,
      minor: 10,
      patch: 0,
    });
    strictEqual(latestVersionTag([]), null);
    strictEqual(latestVersionTag(["not-a-version"]), null);
  });
});

describe("buildRelease", () => {
  const commit = (
    hash: string,
    message: string,
    semver: ReleaseCommit["semver"],
  ): ReleaseCommit => ({
    hash,
    message,
    semver,
  });

  test("breaking commits force a major bump", () => {
    const prev: Version = { major: 1, minor: 2, patch: 3 };
    const data = buildRelease(prev, [
      commit("a", "feat: add thing", "minor"),
      commit("b", "feat!: drop api", "major"),
      commit("c", "fix: repair", "patch"),
    ]);
    deepStrictEqual(data.next, { major: 2, minor: 0, patch: 0 });
    strictEqual(data.majors.length, 1);
    strictEqual(data.minors.length, 1);
    strictEqual(data.patches.length, 1);
  });

  test("features bump minor, fixes bump patch", () => {
    deepStrictEqual(
      buildRelease({ major: 1, minor: 2, patch: 3 }, [commit("a", "feat: add", "minor")]).next,
      { major: 1, minor: 3, patch: 0 },
    );
    deepStrictEqual(
      buildRelease({ major: 1, minor: 2, patch: 3 }, [commit("a", "fix: repair", "patch")]).next,
      { major: 1, minor: 2, patch: 4 },
    );
  });

  test("unknown commits land in the patch list, flagged", () => {
    const data = buildRelease(NEW_VERSION, [commit("a", "merge stuff", "unknown")]);
    deepStrictEqual(data.patches, [
      { hash: "a", message: "unknown: merge stuff", semver: "unknown" },
    ]);
  });

  test("a never-published package starts at 0.1.0", () => {
    deepStrictEqual(buildRelease(NEW_VERSION, [commit("a", "feat: first", "minor")]).next, {
      major: 0,
      minor: 1,
      patch: 0,
    });
  });
});

describe("renderReleaseMarkdown", () => {
  test("sections appear only when they have commits", () => {
    const data = buildRelease(NEW_VERSION, [
      { hash: "a", message: "feat!: drop old api", semver: "major" },
      { hash: "b", message: "feat: add thing", semver: "minor" },
      { hash: "c", message: "chore: tidy", semver: "patch" },
    ]);
    strictEqual(
      renderReleaseMarkdown(data),
      "# Major changes (breaking)\n\n- feat!: drop old api\n\n# Feature updates\n\n- feat: add thing\n\n# Other commits\n\n- chore: tidy\n",
    );
  });

  test("no commits means no markdown", () => {
    strictEqual(renderReleaseMarkdown(buildRelease(NEW_VERSION, [])), "");
  });
});

describe("getCommitsSinceLastTag", () => {
  const fixtures: Fixture[] = [];
  after(async () => {
    for (const fixture of fixtures) {
      await fixture.remove();
    }
  });

  function git(fixture: Fixture, ...args: string[]) {
    return capture("git", args, {
      cwd: fixture.root,
      env: { ...process.env, ...GIT_ENV },
    });
  }

  async function committedFixture(): Promise<Fixture> {
    const fixture = await createFixture("lib-easy-release-");
    fixtures.push(fixture);
    await fixture.write("a.txt", "one\n");
    git(fixture, "init", "--initial-branch=main");
    git(fixture, "add", "-A");
    git(fixture, "commit", "-m", "feat: first feature");
    git(fixture, "tag", "-a", "v0.1.0", "-m", "0.1.0");
    await fixture.write("b.txt", "two\n");
    git(fixture, "add", "-A");
    git(fixture, "commit", "-m", "fix: repair the thing\n\nBREAKING CHANGE: none really");
    await fixture.write("c.txt", "three\n");
    git(fixture, "add", "-A");
    git(fixture, "commit", "-m", "chore: tidy up");
    return fixture;
  }

  test("returns only the commits after the latest version tag", async () => {
    const fixture = await committedFixture();
    const commits = await getCommitsSinceLastTag(fixture.root);
    deepStrictEqual(
      commits.map((commit) => commit.message),
      ["chore: tidy up", "fix: repair the thing"],
    );
    // The BREAKING CHANGE footer classifies as major.
    deepStrictEqual(
      commits.map((commit) => commit.semver),
      ["patch", "major"],
    );
  });

  test("without tags all commits are included", async () => {
    const fixture = await createFixture("lib-easy-release-");
    fixtures.push(fixture);
    await fixture.write("a.txt", "one\n");
    git(fixture, "init", "--initial-branch=main");
    git(fixture, "add", "-A");
    git(fixture, "commit", "-m", "feat: first feature");
    const commits = await getCommitsSinceLastTag(fixture.root);
    deepStrictEqual(
      commits.map((commit) => commit.message),
      ["feat: first feature"],
    );
  });
});
