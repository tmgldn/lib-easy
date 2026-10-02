// biome-ignore-all lint/style/noExcessiveLinesPerFile: one single lifecycle test is the point of this file
/**
 * The end-to-end lifecycle test: one consumer library walked through every
 * lib-easy command against a real project tree and a real git repository,
 * through the happy path and the failure paths. Every stage first makes the
 * flow work, then breaks the exact condition the command must refuse: doctor
 * reports a broken toolchain, each rule of the strict commit message set
 * rejects with the reason, a failing precommit pipeline blocks the commit,
 * a broken consumer blocks check and the push, and publish refuses
 * preconditions, sanity problems and a declined confirmation while
 * --dry-run writes nothing.
 *
 * init -> hooks -> commits through the generated hook launchers -> build ->
 * check -> changelog -> doctor -> dev runner -> upgrade -> publish against a
 * real bare git remote -> a second, breaking release.
 *
 * Everything runs for real: tsc, biome, node --test, git and npm all execute
 * against the fixture. Only the npm registry boundary is doubled —
 * `resolvePublishedVersion`, `audit` and `npm publish` — because those are
 * the networked, irreversible steps. `npm install` relinks the local
 * lib-easy (an offline install), and `npm run build` / `npm run
 * check-build` are the real npm, so the release flow really rebuilds and
 * re-verifies the package before tagging it.
 */

import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { buildProject } from "../build/build.ts";
import { runCommand as runChangelog } from "../cli/changelog.ts";
import { runCommand as runCheck } from "../cli/check.ts";
import { runCommand as runDoctor } from "../cli/doctor.ts";
import { runHook } from "../cli/hook.ts";
import { runCommand as runPublish } from "../cli/publish.ts";
import { run } from "../cli/run.ts";
import { runCommand as runUpgrade } from "../cli/upgrade.ts";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { HOOK_NAMES, HOOKS_DIR, installHooks, readHooksPath } from "../git/hooks.ts";
import { initProject, libEasyRoot, linkSelfInto } from "../init/init.ts";
import type { ReleaseDeps } from "../release/release.ts";
import { capture, runAttached } from "../util/spawn.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
  HOME: "/tmp/lib-easy-e2e-git-home",
};

// The release flow commits and pushes through the ambient environment, so
// pin the git identity process-wide; the git() helper adds the isolated HOME.
process.env.GIT_AUTHOR_NAME = GIT_ENV.GIT_AUTHOR_NAME;
process.env.GIT_AUTHOR_EMAIL = GIT_ENV.GIT_AUTHOR_EMAIL;
process.env.GIT_COMMITTER_NAME = GIT_ENV.GIT_COMMITTER_NAME;
process.env.GIT_COMMITTER_EMAIL = GIT_ENV.GIT_COMMITTER_EMAIL;

interface ConsumerPackageJson extends Record<string, unknown> {
  name?: string;
  version?: string;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  precommit?: unknown;
}

const openFixtures: Fixture[] = [];
let openOrigin: string | null = null;

// Test files run with NODE_TEST_CONTEXT set; any child `node --test` (the
// tests check, the dev runner, `npm run check-build`) would inherit it and
// skip running its files. Clear it so every nested test run is a real one.
delete process.env.NODE_TEST_CONTEXT;

after(async () => {
  for (const fixture of openFixtures) {
    await fixture.remove();
  }
  if (openOrigin !== null) {
    await rm(openOrigin, { recursive: true, force: true });
  }
});

function git(fixture: Fixture, ...args: string[]) {
  return capture("git", args, { cwd: fixture.root, env: { ...process.env, ...GIT_ENV } });
}

/** Runs a lib-easy command from the fixture root, like the real CLI would. */
async function inRoot<T>(root: string, command: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(root);
  try {
    return await command();
  } finally {
    process.chdir(previous);
  }
}

async function readPackageJson(root: string): Promise<ConsumerPackageJson> {
  return JSON.parse(await readFile(join(root, "package.json"), "utf8")) as ConsumerPackageJson;
}

/** A commit attempt that the commit-msg hook must reject, naming the rule. */
function rejectedCommit(fixture: Fixture, rule: string, ...args: string[]): void {
  const result = git(fixture, "commit", ...args);
  const output = `${result.stdout}${result.stderr}`;
  strictEqual(result.status !== 0, true, `expected rejection, got: ${output}`);
  strictEqual(`${result.stderr}`.includes("rejected"), true, output);
  strictEqual(`${result.stderr}`.includes(rule), true, output);
}

test("lifecycle: init, hooks, commit, build, check, changelog, doctor, dev, upgrade, publish", async () => {
  const fixture = await createFixture("lib-easy-e2e-");
  openFixtures.push(fixture);
  const root = fixture.root;
  const repoRoot = libEasyRoot();
  const brokenTest =
    'import { test } from "node:test";\n\ntest("broken", () => {\n  throw new Error("deliberately broken");\n});\n';

  // The generated hook launchers and `npm run build` both exec lib-easy's
  // built bin, so make sure it exists before anything else.
  if (!existsSync(join(repoRoot, "dist", "bin", "lib-easy.js"))) {
    await buildProject(repoRoot);
  }
  await linkSelfInto(root);
  await mkdir(GIT_ENV.HOME, { recursive: true });
  const gitInit = git(fixture, "init", "--initial-branch=main");
  strictEqual(gitInit.status, 0, `${gitInit.stdout}${gitInit.stderr}`);

  // init (through the real CLI): an invalid name is refused, a valid one
  // scaffolds the project, a rerun is a no-op, and unknown commands exit 1.
  const initFixture = await createFixture("lib-easy-e2e-init-");
  openFixtures.push(initFixture);
  strictEqual(git(initFixture, "init", "--initial-branch=main").status, 0);
  await inRoot(initFixture.root, async () => {
    strictEqual(await run(["definitely-not-a-command"]), 1);
    for (const invalid of [
      "Invalid Name!",
      "node_modules",
      ".starts-with-period",
      "_underscore",
      "http",
    ]) {
      strictEqual(await run(["init", "--name", invalid]), 1, `init must refuse "${invalid}"`);
    }
    strictEqual(await run(["init", "--name", "demo-lib-two"]), 0);
    strictEqual(await run(["init", "--name", "demo-lib-two"]), 0);
    return null;
  });
  strictEqual(existsSync(join(initFixture.root, "package.json")), true);
  strictEqual(existsSync(join(initFixture.root, HOOKS_DIR, "pre-commit")), true);

  // init: a full consumer project, at lib-easy 0.0.0 so upgrade has a codemod to apply.
  const written = await initProject(root, { name: "demo-lib", libEasyVersion: "0.0.0" });
  strictEqual(written.includes("package.json"), true);
  strictEqual(written.includes("tsconfig.build.json"), true);
  strictEqual(written.includes("lib/index.test.ts"), true);
  let pkg = await readPackageJson(root);
  strictEqual(pkg.name, "demo-lib");
  strictEqual(pkg.devDependencies?.["lib-easy"], "^0.0.0");
  strictEqual(pkg.scripts?.["check-build"], "exit 1");

  // hooks: installed and wired through core.hooksPath; unknown hooks, a
  // missing hook name and a missing message file are all refused.
  const hookInstall = await installHooks(root);
  strictEqual(hookInstall.hooksPathConfigured, true);
  strictEqual(readHooksPath(root), HOOKS_DIR);
  for (const name of HOOK_NAMES) {
    strictEqual(existsSync(join(root, HOOKS_DIR, name)), true);
  }
  strictEqual(await runHook(["definitely-not-a-hook"]), 1);
  strictEqual(await runHook([]), 1);
  strictEqual(await runHook(["commit-msg"]), 1);

  // doctor (fail): the exit-1 check-build tripwire fails the report, and so
  // do configs that no longer extend lib-easy's and an unset hooks path.
  strictEqual(
    await inRoot(root, () => runDoctor([])),
    1,
    "doctor must fail on the check-build tripwire",
  );
  const biomeConfig = await readFile(join(root, "biome.json"), "utf8");
  const tsConfig = await readFile(join(root, "tsconfig.json"), "utf8");
  await writeFile(join(root, "biome.json"), "{}\n");
  await writeFile(join(root, "tsconfig.json"), "{}\n");
  strictEqual(git(fixture, "config", "--unset", "core.hooksPath").status, 0);
  strictEqual(
    await inRoot(root, () => runDoctor([])),
    1,
    "doctor must fail on broken configs and missing hooks",
  );
  await writeFile(join(root, "biome.json"), biomeConfig);
  await writeFile(join(root, "tsconfig.json"), tsConfig);
  strictEqual((await installHooks(root)).hooksPathConfigured, true);

  // A releasable package.json: everything the publish sanity checks demand,
  // plus a real check-build and a precommit pipeline that drops a marker.
  pkg = await readPackageJson(root);
  pkg.license = "MIT";
  pkg.homepage = "https://github.com/tester/demo-lib";
  pkg.description = "a demo library for the lib-easy end-to-end test";
  pkg.keywords = ["demo", "test", "library", "toolchain", "end-to-end", "lib-easy", "example"];
  pkg.author = "Tester <tester@example.com>";
  pkg.scripts = { ...pkg.scripts, "check-build": 'node --test "lib/**/*.test.ts"' };
  pkg.precommit = [["lib/**", "node -e \"require('node:fs').writeFileSync('marker.txt','ran')\""]];
  await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  const readme = `# demo-lib\n\n${"an end-to-end test fixture readme. ".repeat(30)}`;
  await fixture.write("README.md", readme);

  // commit: through the real generated hooks — every rule of the strict
  // message set rejects with the reason, conventional messages land on main.
  git(fixture, "add", "-A");
  rejectedCommit(fixture, "Conventional Commits standard", "-m", "not a conventional message");
  rejectedCommit(fixture, "valid commit type", "-m", "add: no such type");
  rejectedCommit(fixture, "is not a valid noun", "-m", "feat(123): numeric scope");
  rejectedCommit(fixture, "needs a space after the colon", "-m", "fix:no space");
  rejectedCommit(fixture, "needs only 1 space after the colon", "-m", "fix:  two spaces");
  rejectedCommit(fixture, "needs a description after the colon", "-m", "feat:");
  rejectedCommit(fixture, "line after commit header must be empty", "-m", "feat: two\nlines");
  rejectedCommit(fixture, "commit message is empty", "--allow-empty-message", "-m", "");
  strictEqual(git(fixture, "log", "--oneline", "--all").stdout.trim(), "");
  const committed = git(fixture, "commit", "-m", "feat: initial project");
  strictEqual(committed.status, 0, `${committed.stdout}${committed.stderr}`);
  strictEqual(existsSync(join(root, "marker.txt")), true, "pre-commit pipeline did not run");
  git(fixture, "branch", "-M", "main");
  strictEqual(git(fixture, "log", "-1", "--pretty=%s").stdout.trim(), "feat: initial project");

  // precommit (fail): malformed config is refused, and a failing pipeline
  // command blocks the commit until the config is fixed.
  pkg = await readPackageJson(root);
  const goodPrecommit = pkg.precommit;
  for (const invalid of ["not an array", [["lib/**"]]]) {
    pkg = await readPackageJson(root);
    pkg.precommit = invalid;
    await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
    strictEqual(
      await inRoot(root, () => runHook(["pre-commit"])),
      1,
      `precommit must refuse ${JSON.stringify(invalid)}`,
    );
  }
  pkg = await readPackageJson(root);
  pkg.precommit = goodPrecommit;
  await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  await fixture.write("README.md", `${readme}\n\nA pipeline exercise.\n`);
  pkg = await readPackageJson(root);
  pkg.precommit = [["README.md", 'node -e "process.exit(7)"']];
  await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  git(fixture, "add", "-A");
  const pipelineFail = git(fixture, "commit", "-m", "chore: exercise a failing pipeline");
  strictEqual(pipelineFail.status !== 0, true, "a failing pipeline must block the commit");
  strictEqual(`${pipelineFail.stderr}`.includes("failed"), true, `${pipelineFail.stderr}`);
  pkg = await readPackageJson(root);
  pkg.precommit = goodPrecommit;
  await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  git(fixture, "add", "-A");
  const pipelineOk = git(fixture, "commit", "-m", "chore: exercise the precommit pipeline");
  strictEqual(pipelineOk.status, 0, `${pipelineOk.stdout}${pipelineOk.stderr}`);

  // check (fail): layout violations and a failing consumer test both fail
  // the aggregate, which passes again once they are gone.
  await fixture.write("stray.test.ts", "export const stray = true;\n");
  await fixture.write(".scripts/helpers.ts", "export const helper = true;\n");
  strictEqual(await inRoot(root, () => runCheck([])), 1, "check must fail on layout violations");
  await rm(join(root, "stray.test.ts"), { force: true });
  await rm(join(root, ".scripts"), { recursive: true, force: true });
  await fixture.write("lib/broken.test.ts", brokenTest);
  strictEqual(
    await inRoot(root, () => runCheck([])),
    1,
    "check must fail on a failing consumer test",
  );
  await rm(join(root, "lib", "broken.test.ts"), { force: true });
  strictEqual(
    await inRoot(root, () => runCheck([])),
    0,
    "check must pass once the violations are gone",
  );

  // build: ESM output, declarations, and a runnable generated bin.
  const build = await buildProject(root);
  deepStrictEqual(build.entrypoints, ["cli/index.ts"]);
  deepStrictEqual(build.bins, ["dist/bin/demo-lib.js"]);
  strictEqual(existsSync(join(root, "dist", "cli", "index.js")), true);
  strictEqual(existsSync(join(root, "dist", "lib", "index.js")), true);
  strictEqual(existsSync(join(root, "dist", "lib", "index.d.ts")), true);
  const binPath = join(root, "dist", "bin", "demo-lib.js");
  strictEqual(readFileSync(binPath, "utf8").startsWith("#!/usr/bin/env node"), true);
  const binRun = capture(process.execPath, [binPath]);
  strictEqual(binRun.status, 0, `${binRun.stdout}${binRun.stderr}`);
  strictEqual(binRun.stdout, "todo: implement the cli\n");

  // run: the dispatcher prints usage for no command and for help.
  strictEqual(await run([]), 1);
  strictEqual(await run(["help"]), 0);

  // check: layout, typecheck, lint and tests all pass on the consumer.
  strictEqual(await inRoot(root, () => runCheck([])), 0, "lib-easy check failed on the consumer");

  // A scoped fix and a breaking change, for the changelog sections and the
  // release classification.
  await fixture.write("README.md", `${readme}\n\nA scoped fix.\n`);
  const fixCommit = git(fixture, "commit", "-am", "fix(pipeline): correct the marker step");
  strictEqual(fixCommit.status, 0, `${fixCommit.stdout}${fixCommit.stderr}`);
  await fixture.write("README.md", `${readme}\n\nA breaking change.\n`);
  const firstBreaking = git(
    fixture,
    "commit",
    "-am",
    "feat!: change the default output\n\nBREAKING CHANGE: the default output changed",
  );
  strictEqual(firstBreaking.status, 0, `${firstBreaking.stdout}${firstBreaking.stderr}`);

  // changelog: an Unreleased section with the feature, the scoped fix and
  // the breaking change in their own sections.
  strictEqual(await inRoot(root, () => runChangelog([])), 0);
  const changelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  strictEqual(changelog.includes("## Unreleased"), true);
  strictEqual(changelog.includes("### Features"), true);
  strictEqual(changelog.includes("- initial project"), true);
  strictEqual(changelog.includes("### Bug Fixes"), true);
  strictEqual(changelog.includes("**pipeline:** correct the marker step"), true);
  strictEqual(changelog.includes("### Breaking Changes"), true);
  strictEqual(changelog.includes("the default output changed"), true);

  // doctor: configs extend lib-easy's, check-build is implemented, hooks are installed.
  strictEqual(await inRoot(root, () => runDoctor([])), 0, "lib-easy doctor failed on the consumer");

  // dev: watch mode cannot run inside a test, so its exact runner flags are
  // validated instead — the same node --test invocation with coverage.
  const dev = capture(
    process.execPath,
    ["--test", "--experimental-test-coverage", "lib/**/*.test.ts"],
    {
      cwd: root,
    },
  );
  strictEqual(dev.status, 0, `${dev.stdout}${dev.stderr}`);

  // upgrade (fail then pass): without the dependency it refuses; with it
  // the 0.0.1 codemod applies and the range is bumped, and a rerun is a no-op.
  const pkgText = await readFile(join(root, "package.json"), "utf8");
  const withoutLibEasy = JSON.parse(pkgText) as ConsumerPackageJson;
  const remaining = Object.entries(withoutLibEasy.devDependencies ?? {}).filter(
    ([name]) => name !== "lib-easy",
  );
  withoutLibEasy.devDependencies = Object.fromEntries(remaining);
  await writeFile(join(root, "package.json"), `${JSON.stringify(withoutLibEasy, null, 2)}\n`);
  strictEqual(
    await inRoot(root, () => runUpgrade([])),
    1,
    "upgrade must fail without the lib-easy dependency",
  );
  await writeFile(join(root, "package.json"), pkgText);
  strictEqual(
    await inRoot(root, () => runUpgrade([])),
    0,
    "lib-easy upgrade failed on the consumer",
  );
  pkg = await readPackageJson(root);
  strictEqual(pkg.devDependencies?.["lib-easy"], "^0.1.0");
  strictEqual(await inRoot(root, () => runUpgrade([])), 0, "a second upgrade must be a no-op");

  // publish: the release flow against real git and real npm; only the
  // registry lookup, audit and the publish step itself are doubled.
  const npmCalls: string[][] = [];
  const published: string[] = [];
  let registryVersion: { major: number; minor: number; patch: number } | null = null;
  const deps: Partial<ReleaseDeps> = {
    resolvePublishedVersion: async () => ({ version: registryVersion }),
    audit: async () => {},
    ask: async () => "y",
    npm: async (args) => {
      npmCalls.push([...args]);
      if (args[0] === "install") {
        // An offline install: relink the local lib-easy, its bin and the node types.
        await linkSelfInto(root);
        const binDir = join(root, "node_modules", ".bin");
        await mkdir(binDir, { recursive: true });
        if (!existsSync(join(binDir, "lib-easy"))) {
          await symlink(
            join(repoRoot, "dist", "bin", "lib-easy.js"),
            join(binDir, "lib-easy"),
            "file",
          );
        }
        return 0;
      }
      if (args[0] === "publish") {
        published.push((await readPackageJson(root)).version ?? "");
        return 0;
      }
      return runAttached("npm", args, { cwd: root });
    },
  };
  git(fixture, "add", "-A");
  const prepared = git(fixture, "commit", "-m", "chore: prepare the first release");
  strictEqual(prepared.status, 0, `${prepared.stdout}${prepared.stderr}`);

  // A real bare remote: the preconditions, the pre-push hook and the release
  // push all run against it.
  const origin = await mkdtemp(join(tmpdir(), "lib-easy-e2e-origin-"));
  openOrigin = origin;
  strictEqual(capture("git", ["init", "--bare", origin]).status, 0);
  strictEqual(git(fixture, "remote", "add", "origin", origin).status, 0);

  // publish (fail): with a remote configured, main must track origin/main.
  strictEqual(
    await inRoot(root, () => runPublish([], deps)),
    1,
    "publish must fail before main tracks origin/main",
  );

  // The real push wires the upstream and exercises the pre-push hook.
  const wired = git(fixture, "push", "-u", "origin", "main");
  strictEqual(wired.status, 0, `${wired.stdout}${wired.stderr}`);
  strictEqual(`${wired.stdout}`.includes("check: ok"), true, "the pre-push hook did not run check");
  strictEqual(`${git(fixture, "ls-remote", "--heads", "origin").stdout}`.includes("main"), true);

  // pre-push (fail): a broken consumer blocks the push.
  await fixture.write("lib/broken.test.ts", brokenTest);
  const blocked = git(fixture, "push", "origin", "main");
  strictEqual(blocked.status !== 0, true, "a failing check must block the push");
  strictEqual(`${blocked.stdout}`.includes("check: FAILED"), true, `${blocked.stdout}`);
  await rm(join(root, "lib", "broken.test.ts"), { force: true });

  // publish (fail): uncommitted files refuse the release.
  await fixture.write("stray.txt", "uncommitted\n");
  strictEqual(
    await inRoot(root, () => runPublish([], deps)),
    1,
    "publish must fail on uncommitted files",
  );
  await rm(join(root, "stray.txt"), { force: true });

  // publish (fail): package.json sanity problems refuse the release. While
  // local is ahead of the remote that precondition fires first; once level,
  // every sanity rule rejects the broken metadata.
  pkg = await readPackageJson(root);
  const goodPkg: ConsumerPackageJson = { ...pkg };
  const brokenPkg: ConsumerPackageJson = { ...pkg };
  brokenPkg.license = undefined;
  brokenPkg.homepage = undefined;
  brokenPkg.files = undefined;
  brokenPkg.engines = undefined;
  brokenPkg.keywords = ["demo"];
  brokenPkg.description = "too short";
  brokenPkg.scripts = undefined;
  await writeFile(join(root, "package.json"), `${JSON.stringify(brokenPkg, null, 2)}\n`);
  await fixture.write("README.md", "too short\n");
  const brokeMeta = git(fixture, "commit", "-am", "chore: break the package metadata");
  strictEqual(brokeMeta.status, 0, `${brokeMeta.stdout}${brokeMeta.stderr}`);
  strictEqual(
    await inRoot(root, () => runPublish([], deps)),
    1,
    "publish must fail while local is ahead of the remote",
  );
  strictEqual(git(fixture, "push", "origin", "main").status, 0, "the broken metadata must push");
  strictEqual(
    await inRoot(root, () => runPublish([], deps)),
    1,
    "publish must fail the package.json sanity checks",
  );
  await writeFile(join(root, "package.json"), `${JSON.stringify(goodPkg, null, 2)}\n`);
  await fixture.write("README.md", readme);
  const fixedMeta = git(fixture, "commit", "-am", "chore: restore the package metadata");
  strictEqual(fixedMeta.status, 0, `${fixedMeta.stdout}${fixedMeta.stderr}`);
  strictEqual(git(fixture, "push", "origin", "main").status, 0, "the restored metadata must push");

  // publish (fail): declining the confirmation aborts without touching anything.
  const versionBefore = (await readPackageJson(root)).version;
  strictEqual(
    await inRoot(root, () => runPublish([], { ...deps, ask: async () => "n" })),
    1,
    "a declined confirmation must abort the release",
  );
  strictEqual((await readPackageJson(root)).version, versionBefore);
  strictEqual(git(fixture, "tag", "--list", "v*").stdout.trim(), "");

  // publish (--dry-run): the whole release is planned and nothing is written.
  strictEqual(await inRoot(root, () => runPublish(["--dry-run"], deps)), 0, "the dry run failed");
  strictEqual((await readPackageJson(root)).version, versionBefore);
  strictEqual(git(fixture, "tag", "--list", "v*").stdout.trim(), "");
  const plannedChangelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  strictEqual(
    plannedChangelog.includes("## v0.1.0"),
    false,
    "the dry run must not write the release section",
  );

  const release = await inRoot(root, () => runPublish([], deps));
  strictEqual(release, 0, "lib-easy publish failed on the consumer");

  // The release really happened: version, changelog section, tag, release
  // commit and the pushed remote — and the release commit went through the
  // real hooks too.
  pkg = await readPackageJson(root);
  strictEqual(pkg.version, "0.1.0");
  const releaseChangelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  strictEqual(releaseChangelog.includes("## v0.1.0"), true);
  strictEqual(git(fixture, "tag", "--list", "v*").stdout.trim(), "v0.1.0");
  strictEqual(git(fixture, "log", "-1", "--pretty=%s").stdout.trim(), "ci: release v0.1.0");
  strictEqual(`${git(fixture, "ls-remote", "--tags", "origin").stdout}`.includes("v0.1.0"), true);
  deepStrictEqual(published, ["0.1.0"]);

  // The rebuilt output carries the license banner after the shebang.
  const banner = "/**! demo-lib | Tester <tester@example.com> | @license MIT */";
  const releasedBin = readFileSync(binPath, "utf8");
  strictEqual(releasedBin.startsWith("#!/usr/bin/env node"), true);
  strictEqual(releasedBin.includes(banner), true);
  strictEqual(
    readFileSync(join(root, "dist", "cli", "index.js"), "utf8").startsWith(banner),
    true,
    "the main export did not get the license banner",
  );

  // A second release cycle: commits since v0.1.0 classify, the Unreleased
  // changelog section is replaced in place, and a breaking change on 0.1.0
  // releases 1.0.0 from the registry version.
  await fixture.write("README.md", `${readme}\n\nThe legacy flags are gone.\n`);
  const secondBreaking = git(
    fixture,
    "commit",
    "-am",
    "feat(api)!: replace the legacy flags\n\nBREAKING CHANGE: the legacy flags are gone",
  );
  strictEqual(secondBreaking.status, 0, `${secondBreaking.stdout}${secondBreaking.stderr}`);
  strictEqual(await inRoot(root, () => runChangelog([])), 0);
  const secondChangelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  strictEqual(secondChangelog.includes("### Breaking Changes"), true);
  strictEqual(secondChangelog.includes("the legacy flags are gone"), true);
  git(fixture, "add", "-A");
  const refreshed = git(fixture, "commit", "-m", "docs: refresh the changelog");
  strictEqual(refreshed.status, 0, `${refreshed.stdout}${refreshed.stderr}`);
  strictEqual(git(fixture, "push", "origin", "main").status, 0, "the second cycle must push");

  registryVersion = { major: 0, minor: 1, patch: 0 };
  const secondRelease = await inRoot(root, () => runPublish([], deps));
  strictEqual(secondRelease, 0, "the second release failed");
  pkg = await readPackageJson(root);
  strictEqual(pkg.version, "1.0.0");
  const thirdChangelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  strictEqual(thirdChangelog.includes("## v1.0.0"), true);
  strictEqual(git(fixture, "tag", "--list", "v*").stdout.trim(), "v0.1.0\nv1.0.0");
  strictEqual(`${git(fixture, "ls-remote", "--tags", "origin").stdout}`.includes("v1.0.0"), true);
  deepStrictEqual(published, ["0.1.0", "1.0.0"]);
  deepStrictEqual(npmCalls.at(-1), ["publish"]);
  strictEqual(
    npmCalls.some((call) => call.join(" ") === "run build"),
    true,
    "the release flow did not rebuild",
  );
  strictEqual(
    npmCalls.some((call) => call.join(" ") === "run check-build"),
    true,
    "the release flow did not run check-build",
  );
});
