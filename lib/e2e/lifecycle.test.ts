// biome-ignore-all lint/style/noExcessiveLinesPerFile: one single lifecycle test is the point of this file
/**
 * The end-to-end lifecycle test: one consumer library walked through every
 * piece of the lib API, with **no real git and no real npm**. Exactly one
 * `test()` case, composed of stage functions, each asserting with a precise
 * message so a failure names its stage.
 *
 * The consumer fixture is a real on-disk project — tsc, biome and
 * `node --test` genuinely run against it — while every git and npm
 * child_process call is processed **inside this process** by the mock
 * package sandbox: the `ProcessRouter` installed through the spawn seam
 * routes git argv to `MockGit` and npm argv to `MockNpm`, passing everything
 * else through to the real child_process. The mocks throw on unknown argv
 * forms, so they can never silently drift from what lib emits, and every
 * invocation is recorded for exact-argv assertions.
 *
 * The release flow runs unmodified (`runRelease` with no injected git/npm
 * deps): the real `resolvePublishedVersion`, `npmAudit`, the default npm
 * runner and `realGit` all flow through the seam into the mocks. Only `ask`
 * stays injectable. Because everything executes in this process, the
 * coverage gate (`lib/e2e/gate.ts`, wired to check-build) sees it all.
 */

import { deepStrictEqual, match, rejects, strictEqual, throws } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import { buildProject } from "../build/build.ts";
import {
  collectCommitsSinceTag,
  composeChangelog,
  renderChangelog,
  UNRELEASED_HEADING,
  writeChangelogSection,
} from "../changelog/changelog.ts";
import { checkLayout } from "../check/layout.ts";
import { allChecks } from "../check/registry.ts";
import { runChecks } from "../check/run.ts";
import { run as runCli } from "../cli/run.ts";
import { commitMessageProblem, formatProblems, parseCommitMessage } from "../commit/commit.ts";
import { diagnose } from "../doctor/doctor.ts";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { HOOK_NAMES, HOOKS_DIR, installHooks, readHooksPath } from "../git/hooks.ts";
import { ensureGitRepo } from "../git/repo.ts";
import { commitMsgHook, run as runCommitMsgBin } from "../hooks/commit-msg.ts";
import { run as runPreCommitBin } from "../hooks/pre-commit.ts";
import { run as runPrePushBin } from "../hooks/pre-push.ts";
import { initProject, libEasyRoot, libEasyVersion, linkSelfInto } from "../init/init.ts";
import { validateNpmName } from "../init/npmName.ts";
import { globToRegex, shellEscape } from "../precommit/glob.ts";
import { instructionsToPipelines, normalizeGlob } from "../precommit/pipelines.ts";
import { runPrecommit } from "../precommit/precommit.ts";
import {
  buildRelease,
  getCommitsSinceLastTag,
  latestVersionTag,
  renderReleaseMarkdown,
} from "../release/conventional.ts";
import {
  bannerComment,
  injectBanners,
  type ReleaseOptions,
  runRelease,
} from "../release/release.ts";
import { MockGit, MockNpm, ProcessRouter, splitShellWords } from "../release/sandbox.ts";
import { sanityCheckPackageJson } from "../release/sanity.ts";
import {
  isFirstBefore,
  NEW_VERSION,
  nextVersion,
  parseVersion,
  versionToString,
} from "../release/version.ts";
import {
  compareVersions,
  installedLibEasyVersion,
  migrations,
  pendingMigrations,
  projectTemplateOptions,
  runPendingMigrations,
  updateDependencyRange,
} from "../upgrade/migrations.ts";
import {
  mergeAdditions,
  readTemplateTree,
  renderTemplate,
  type TemplateOptions,
  templateAdditions,
} from "../upgrade/templates.ts";
import { ask } from "../util/ask.ts";
import { dependencyBin } from "../util/bins.ts";
import { readJson, writeJson } from "../util/json.ts";
import { errorMessage, print, printErr, printErrLine, printLine } from "../util/out.ts";
import {
  capture,
  realRunAttached,
  realRunShellAttached,
  runAttached,
  runShellAttached,
  useProcessExecutor,
} from "../util/spawn.ts";
import type { Streams } from "../util/streams.ts";

// Test files run with NODE_TEST_CONTEXT set; any child `node --test` (the
// checks, the real check-build run) would inherit it and skip running its
// files. Clear it so every nested test run is a real one.
delete process.env.NODE_TEST_CONTEXT;

// Assertion patterns, hoisted so repeated matching never recompiles them.
const CANNOT_FIND = /cannot find/;
const UNTERMINATED = /unterminated/;
const UNSUPPORTED_ARGV = /unsupported argv/;
const UNSUPPORTED = /unsupported/;
const INITIAL_OID = /# branch\.oid \(initial\)\n# branch\.head main/;
const DETACHED_HEAD = /# branch\.head \(detached\)/;
const FEAT_ONE = /feat: one/;
const LINE_COL = /^1:5 /;
const BUILD_FAILED = /build failed while running tsc/;
const NO_BUILD_CONFIG = /tsconfig.build.json not found/;
const GIT_LOG_FAILED = /git log failed/;
const GIT_TAG_FAILED = /git tag failed/;
const ONLY_JSON_UPDATES = /only \.json files can update/;
const NO_TEMPLATE_TREE = /no template tree/;
const NOT_A_VERSION_DIR = /is not a version directory/;
const UNKNOWN_TEMPLATE_TOKEN = /unknown template token/;
const RELEASE_NOTES_SECTIONS =
  /^# Major changes \(breaking\)\n\n- feat!: a break\n\n# Feature updates\n\n- feat: a feature\n\n# Other commits\n\n- fix: a fix\n- unknown: not conventional\n$/;
const FEATURES_SECTION =
  /^### Features\n\n- solo break without a footer\n- \*\*footer:\*\* drop the legacy flags\n/;

interface ConsumerPackageJson extends Record<string, unknown> {
  name?: string;
  version?: string;
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  precommit?: unknown;
  allowScripts?: unknown;
  license?: string;
  homepage?: string;
  description?: string;
  keywords?: string[];
  author?: string | { name?: string; email?: string; url?: string };
}

interface StageContext {
  /** The consumer fixture every stage works on. */
  fixture: Fixture;
  root: string;
  /** Fresh disposable fixtures for one-off scenarios. */
  temp(): Promise<Fixture>;
  git: MockGit;
  npm: MockNpm;
  router: ProcessRouter;
  /** Everything the release flow logs, for asserting its decisions. */
  logs: string[];
  /** The canonical, releasable consumer package.json to restore between scenarios. */
  consumer: ConsumerPackageJson;
  readme: string;
}

interface CheckOutcome {
  name: string;
  error: unknown;
}

const BROKEN_TEST =
  'import { test } from "node:test";\n\ntest("broken", () => {\n  throw new Error("deliberately broken");\n});\n';
const MARKER_COMMAND = "node -e \"require('node:fs').writeFileSync('marker.txt','ran')\"";
const APPEND_COMMAND = "node -e \"require('node:fs').appendFileSync('marker.txt','x')\"";
/** The lib-only consumer template the mini fixtures share. */
const MINI_FIXTURE_FILES = {
  "tsconfig.json": '{\n  "extends": "lib-easy/tsconfig.json",\n  "include": ["lib/**/*.ts"]\n}\n',
  "tsconfig.build.json":
    '{\n  "extends": "./tsconfig.json",\n  "compilerOptions": {\n    "noEmit": false,\n    "declaration": true,\n    "outDir": "dist",\n    "rootDir": "."\n  },\n  "exclude": ["lib/**/*.test.ts"]\n}\n',
  "lib/index.ts": "export const value = 1;\n",
};

/** Writes a lib-only mini consumer with the given package.json content. */
async function miniConsumer(fixture: Fixture, packageJson: string): Promise<void> {
  await fixture.writeTree({ "package.json": packageJson, ...MINI_FIXTURE_FILES });
  await linkSelfInto(fixture.root);
}

function assertIncludes(text: string, fragment: string, message?: string): void {
  strictEqual(text.includes(fragment), true, `${message} (wanted "${fragment}")`);
}

function assertValid(errors: string[], message: string): void {
  deepStrictEqual(errors, [], message);
}

function hasCall(calls: readonly string[][], expected: readonly string[]): boolean {
  return calls.some(
    (call) =>
      call.length === expected.length && call.every((value, index) => value === expected[index]),
  );
}

/**
 * A fake console: a Streams triple whose stdout/stderr collect every write
 * and whose stdin queues answers, so the code under test never touches the
 * console the test runner reports on.
 */
interface FakeConsole extends Streams {
  /** Everything written to stdout, in write order. */
  out: string[];
  /** Everything written to stderr, in write order. */
  err: string[];
  /** Queues a line on stdin for the next question. */
  answer(text: string): void;
}

function fakeConsole(): FakeConsole {
  const input = new PassThrough();
  const out: string[] = [];
  const err: string[] = [];
  const sink = (lines: string[]) =>
    new Writable({
      write: (chunk, _encoding, callback) => {
        lines.push(String(chunk));
        callback();
      },
    });
  return {
    stdin: input,
    stdout: sink(out),
    stderr: sink(err),
    out,
    err,
    answer: (text) => {
      input.write(`${text}\n`);
    },
  };
}
function readPkg(root: string): Promise<ConsumerPackageJson> {
  return readJson<ConsumerPackageJson>(join(root, "package.json"));
}

async function writePkg(root: string, pkg: ConsumerPackageJson): Promise<void> {
  await writeJson(join(root, "package.json"), pkg);
}

async function runAllChecks(root: string): Promise<CheckOutcome[]> {
  const checks = await allChecks();
  return Promise.all(
    checks.map(async (check) => {
      try {
        await check.run({ root });
        return { name: check.name, error: null };
      } catch (error) {
        return { name: check.name, error };
      }
    }),
  );
}

function failingOutcome(outcomes: CheckOutcome[], name: string): unknown {
  const outcome = outcomes.find((candidate) => candidate.name === name);
  strictEqual(
    outcome !== undefined && outcome.error !== null,
    true,
    `check "${name}" must fail, got: ${outcomes.map((o) => `${o.name}=${errorMessage(o.error ?? "ok")}`).join("; ")}`,
  );
  return outcome?.error;
}

/** Runs one stage, naming it in the failure message so a break is attributable. */
async function stage(name: string, body: () => void | Promise<void>): Promise<void> {
  try {
    await body();
  } catch (error) {
    throw new Error(`stage ${name} failed: ${errorMessage(error)}`, { cause: error });
  }
}

async function stageSeam(ctx: StageContext): Promise<void> {
  // Without an executor the real child_process runs, byte-identical to production.
  useProcessExecutor(null);
  const version = capture(process.execPath, ["--version"]);
  strictEqual(version.status, 0, "real child_process must answer without an executor");
  const missing = capture("lib-easy-not-a-command", []);
  strictEqual(missing.status, null, "a missing command answers with a null status");
  strictEqual(missing.stdout, "", "a failed spawn answers with empty stdout");
  throws(() => dependencyBin("typescript", "bin/definitely-missing"), CANNOT_FIND);
  const attached = fakeConsole();
  strictEqual(
    await runAttached(process.execPath, ["--version"], { streams: attached }),
    0,
    "attached runs stay real",
  );
  assertIncludes(
    attached.out.join(""),
    process.version,
    "attached children write to the given streams",
  );
  strictEqual(
    await realRunAttached(process.execPath, ["-e", ""], {
      cwd: process.cwd(),
      env: {},
    }),
    0,
    "attached runs accept a cwd and an env",
  );
  const shelled = fakeConsole();
  strictEqual(
    await runShellAttached(`${process.execPath} --version`, { streams: shelled }),
    0,
    "shell runs stay real",
  );
  assertIncludes(
    shelled.out.join(""),
    process.version,
    "shell children write to the given streams",
  );
  // Without options the process console answers; keep the probe silent.
  strictEqual(await runAttached(process.execPath, ["-e", ""]), 0, "options are optional");
  strictEqual(await runShellAttached(`${process.execPath} -e ""`), 0, "shell options are optional");
  useProcessExecutor(ctx.router);

  // ask: both prompt shapes, plus trimming, through a real readline, with
  // the prompt echoed to the given stdout and the answer read from stdin.
  const asked = fakeConsole();
  asked.answer(" y ");
  strictEqual(await ask("ready? ", asked), "y", "ask must trim the answer");
  assertIncludes(asked.out.join(""), "ready? ", "the prompt reaches the given stdout");
  const declinedAsk = fakeConsole();
  declinedAsk.answer("n");
  strictEqual(await ask("ready?", declinedAsk), "n", "ask must append a space itself");
  assertIncludes(declinedAsk.out.join(""), "ready? ", "ask appends its own space");

  strictEqual(errorMessage(new Error("boom")), "boom");
  strictEqual(errorMessage(42), "42");

  // Output helpers: every print names the streams it writes to.
  const io = fakeConsole();
  printLine("seam: print helpers ok", io);
  print("seam: print ok\n", io);
  printErrLine("seam: printErr helpers ok", io);
  printErr("seam: printErr ok\n", io);
  deepStrictEqual(
    io.out,
    ["seam: print helpers ok\n", "seam: print ok\n"],
    "print writes to stdout",
  );
  deepStrictEqual(
    io.err,
    ["seam: printErr helpers ok\n", "seam: printErr ok\n"],
    "printErr writes to stderr",
  );

  // splitShellWords: quotes, escapes, and unterminated strings.
  deepStrictEqual(splitShellWords(`node -e 'it'\\''s'`), ["node", "-e", "it's"]);
  deepStrictEqual(splitShellWords('cmd "two words" plain'), ["cmd", "two words", "plain"]);
  deepStrictEqual(splitShellWords("cmd a\\ b"), ["cmd", "a b"]);
  deepStrictEqual(splitShellWords("trailing\\"), ["trailing"]);
  throws(() => splitShellWords("cmd 'unterminated"), UNTERMINATED);
  throws(() => splitShellWords('cmd "unterminated'), UNTERMINATED);

  // Real children that die badly still answer with empty output, and a
  // command that cannot spawn rejects instead of resolving.
  const killed = capture(process.execPath, ["-e", "process.kill(process.pid, 'SIGKILL')"]);
  strictEqual(killed.status, null, "a killed child answers with a null status");
  strictEqual(killed.stdout, "", "a killed child answers with empty stdout");
  await rejects(() => realRunAttached("lib-easy-not-a-command", [], { streams: fakeConsole() }));
  const failedShell = fakeConsole();
  strictEqual(
    await realRunShellAttached("lib-easy-not-a-command", { streams: failedShell }),
    127,
    "a shell pipeline reports the shell's own exit code",
  );
  assertIncludes(
    failedShell.err.join(""),
    "not found",
    "the shell's own error reaches the given streams",
  );

  // The sandbox surface, driven directly: every scripted state and every
  // unknown argv form must answer exactly.
  const mocks = new MockGit();
  strictEqual(new MockGit().upstream, null, "a remote-less repo has no upstream");
  strictEqual(new MockGit({ remotes: ["origin"] }).upstream, "origin/main");
  strictEqual(
    new MockGit({ remotes: ["origin"], upstream: null }).upstream,
    null,
    "an explicit null upstream sticks",
  );
  deepStrictEqual(new MockGit({ tags: ["v0.1.0"] }).tags, ["v0.1.0"], "seeded tags exist");
  match(
    mocks.capture(["status", "--porcelain=2", "--branch"], ctx.root).stdout,
    INITIAL_OID,
    "a fresh repo reports an initial oid",
  );
  match(
    new MockGit({ detachedHead: true }).capture(["status", "--porcelain=2", "--branch"], ctx.root)
      .stdout,
    DETACHED_HEAD,
    "a detached head reports itself",
  );
  const staged = new MockGit({ stagedFiles: ["a.ts"] });
  staged.shellAdd(["b.ts"]);
  deepStrictEqual(staged.stagedFiles, ["a.ts", "b.ts"], "shellAdd records new staging");
  throws(() => mocks.capture(["config", "other.key"], ctx.root), UNSUPPORTED_ARGV);
  throws(() => mocks.capture(["config", "core.hooksPath", "a", "b"], ctx.root), UNSUPPORTED);
  throws(() => mocks.capture(["diff", "--name-only"], ctx.root), UNSUPPORTED_ARGV);
  deepStrictEqual(
    new MockGit({ tags: ["v1.0.0"] }).capture(["tag", "--list"], ctx.root).stdout,
    "v1.0.0",
    "a bare --list defaults to every tag",
  );
  deepStrictEqual(
    new MockGit({ tags: ["v1.0.0"] }).capture(["tag", "--list", "v1.0.0"], ctx.root).stdout,
    "v1.0.0",
    "an exact pattern matches exactly",
  );
  throws(() => mocks.capture(["tag", "nonsense"], ctx.root), UNSUPPORTED_ARGV);
  throws(() => mocks.capture(["nonsense"], ctx.root), UNSUPPORTED_ARGV);
  strictEqual(
    new MockGit().capture(["tag", "-a"], ctx.root).status,
    0,
    "an annotated tag without a name still succeeds",
  );
  throws(() => mocks.capture(["log"], ctx.root), UNSUPPORTED_ARGV);
  const ranged = new MockGit({ commits: ["feat: one"] });
  match(
    ranged.capture(["log", "--pretty=format:%H%x1f%B%x1e", "v9.9.9..HEAD"], ctx.root).stdout,
    FEAT_ONE,
    "an unknown range start lists everything",
  );
  throws(() => mocks.capture(["add", "file.txt"], ctx.root), UNSUPPORTED_ARGV);
  throws(() => mocks.capture(["commit", "file.txt"], ctx.root), UNSUPPORTED_ARGV);
  mocks.capture(["commit", "-m"], ctx.root);
  strictEqual(mocks.commits.at(-1)?.message, "", "a -m without a message commits the empty string");

  const store = new MockNpm({ publishedVersions: { seeded: "1.2.3" } });
  strictEqual(store.captureCommand(["show", "seeded", "version"]).stdout, "1.2.3\n");
  strictEqual(
    store.captureCommand(["whoami"]).stdout,
    "tester\n",
    "whoami answers the logged-in user",
  );
  strictEqual(
    store.captureCommand(["owner", "ls", "seeded"]).stdout,
    "tester <tester@example.com>\n",
    "an unscripted package is owned by whoami",
  );
  store.owners.set("seeded", ["someone-else"]);
  strictEqual(
    store.captureCommand(["owner", "ls", "seeded"]).stdout,
    "someone-else <someone-else@example.com>\n",
    "scripted owners answer",
  );
  const authless = new MockNpm();
  authless.whoami = null;
  strictEqual(authless.captureCommand(["whoami"]).status, 1, "a missing login fails whoami");
  const npmMock = new MockNpm();
  throws(() => npmMock.captureCommand(["show", "seeded"]), UNSUPPORTED_ARGV);
  await rejects(() => npmMock.runCommand(["install", "--extra"], ctx.root), UNSUPPORTED_ARGV);
  await rejects(() => npmMock.runCommand(["run", "build", "--flag"], ctx.root), UNSUPPORTED_ARGV);
  await rejects(
    () => npmMock.runCommand(["run", "check-build", "extra"], ctx.root),
    UNSUPPORTED_ARGV,
  );
  await rejects(() => npmMock.runCommand(["publish", "extra"], ctx.root), UNSUPPORTED_ARGV);
  // A command with no handler throws synchronously inside runCommand itself.
  throws(() => npmMock.runCommand(["nonsense"], ctx.root), UNSUPPORTED_ARGV);
  const nameless = await ctx.temp();
  await nameless.write("package.json", "{}\n");
  strictEqual(
    await npmMock.runCommand(["run", "build"], nameless.root),
    1,
    "a failed build reports failure like npm",
  );
  strictEqual(
    await npmMock.runCommand(["publish"], nameless.root),
    0,
    "a publish without name or version still records",
  );
  deepStrictEqual(npmMock.published, [{ name: "", version: "" }]);
  const realless = new MockNpm();
  realless.checkBuild = "real";
  strictEqual(
    await realless.runCommand(["run", "check-build"], ctx.root),
    0,
    "check-build without a real runner answers success",
  );

  // The router: no cwd falls back to process.cwd(), and shell pipelines only
  // ever carry `git add <paths>`.
  const router = new ProcessRouter(new MockGit(), new MockNpm());
  router.captureSync("git", ["config", "core.hooksPath", "x"]);
  strictEqual(await router.run("git", ["remote"]), 0);
  strictEqual(await router.run("npm", ["audit"]), 0);
  const passThrough = fakeConsole();
  strictEqual(
    await router.run(process.execPath, ["--version"], { streams: passThrough }),
    0,
    "other commands pass through",
  );
  assertIncludes(
    passThrough.out.join(""),
    process.version,
    "pass-through commands write to the given streams",
  );
  throws(() => router.runShell("git push"));
  throws(() => router.runShell("npm install"));
  strictEqual(await router.runShell("git add 'a b.ts'"), 0);
  deepStrictEqual(router.git.shellCalls, [["a b.ts"]], "shell staging unquotes its paths");
}

async function stageInit(ctx: StageContext): Promise<void> {
  // The npm name rule matrix, per part so scoped names work.
  const invalid: [name: string, error: string][] = [
    ["Invalid Name!", "capital letters"],
    ["has space", "can no longer contain spaces"],
    ["na'me!", "special characters"],
    [".hidden", "cannot start with a period"],
    ["_private", "cannot start with an underscore"],
    ["node_modules", "blacklisted"],
    ["favicon.ico", "blacklisted"],
    ["http", "core module name"],
    ["a/b/c", "one slash"],
    ["no-scope/name", "scope must start with @"],
    ["@/name", "greater than zero"],
    ["name/", "greater than zero"],
    [" trailing", "leading or trailing spaces"],
    ["x".repeat(215), "214 characters"],
  ];
  for (const [name, error] of invalid) {
    const validation = validateNpmName(name);
    strictEqual(validation.valid, false, `"${name.slice(0, 40)}" must be invalid`);
    assertIncludes(validation.errors.join("\n"), error, `"${name.slice(0, 40)}" must report`);
  }
  for (const name of ["demo-lib", "a", "@scope/demo-lib", "@1/x"]) {
    assertValid(validateNpmName(name).errors, `"${name}" must be a valid package name`);
  }

  // initProject runs the seed migration chain: every file comes from the
  // template tree, folded up to the running version. A rerun writes nothing.
  const written = await initProject(ctx.root, { name: "demo-lib", libEasyVersion: "0.3.0" });
  for (const file of [
    "package.json",
    "tsconfig.json",
    "tsconfig.build.json",
    "biome.json",
    "cli/index.ts",
    "lib/index.ts",
    "lib/cli/run.ts",
    "lib/index.test.ts",
    ".gitignore",
  ]) {
    strictEqual(written.includes(file), true, `init must create ${file}`);
    strictEqual(existsSync(join(ctx.root, file)), true, `init must leave ${file} on disk`);
  }
  deepStrictEqual(
    await initProject(ctx.root, { name: "demo-lib", libEasyVersion: "0.3.0" }),
    [],
    "rerun must be a no-op",
  );

  const pkg = await readPkg(ctx.root);
  strictEqual(pkg.name, "demo-lib");
  strictEqual(pkg.devDependencies?.["lib-easy"], "^0.3.0");
  strictEqual(pkg.scripts?.["check-build"], "exit 1");
  strictEqual(pkg.scripts?.dev, "lib-easy dev");
  strictEqual(pkg.scripts?.coverage, "lib-easy coverage");
  strictEqual(pkg.scripts?.prepublishOnly, "lib-easy pre-publish");
  deepStrictEqual(pkg.allowScripts, { "lib-easy": "*" }, "init must allow lib-easy's scripts");
  deepStrictEqual(
    pkg.precommit,
    [["lib/**/*.ts", "npx @biomejs/biome check --write"]],
    "init must scaffold a precommit pipeline",
  );
  await linkSelfInto(ctx.root);
  strictEqual(
    existsSync(join(ctx.root, "node_modules", "lib-easy", "package.json")),
    true,
    "init must link lib-easy",
  );

  // An older pin seeds the project with the templates of its own era only.
  const legacy = await ctx.temp();
  const legacyWritten = await initProject(legacy.root, {
    name: "legacy-lib",
    libEasyVersion: "0.0.0",
  });
  strictEqual(
    legacyWritten.includes("package.json") && !legacyWritten.includes("tsconfig.build.json"),
    true,
    "the 0.0.0 chain has no build config yet",
  );
  const legacyPkg = await readPkg(legacy.root);
  strictEqual(legacyPkg.devDependencies?.["lib-easy"], "^0.0.0");
  strictEqual(legacyPkg.allowScripts, undefined, "allowScripts arrives with the 0.3.0 migration");
  strictEqual(legacyPkg.scripts?.coverage, undefined);
  strictEqual(legacyPkg.scripts?.prepublishOnly, undefined);

  // A scoped name strips the scope from the generated bin.
  const scoped = await ctx.temp();
  const scopedWritten = await initProject(scoped.root, {
    name: "@scope/demo-lib",
    libEasyVersion: "0.3.0",
  });
  strictEqual(scopedWritten.includes("package.json"), true);
  const scopedPkg = await readPkg(scoped.root);
  deepStrictEqual(
    scopedPkg.bin,
    { "demo-lib": "./dist/bin/demo-lib.js" },
    "scoped bins drop the scope",
  );

  // ensureGitRepo creates a repository outside one and leaves existing ones alone.
  ctx.git.notARepo = true;
  const fresh = ensureGitRepo(ctx.root);
  strictEqual(fresh.created, true, "ensureGitRepo must create a repository when there is none");
  strictEqual(fresh.gitError, undefined, "a created repository reports no git error");
  strictEqual(
    hasCall(ctx.git.calls, ["rev-parse", "--git-dir"]) &&
      hasCall(ctx.git.calls, ["init", "-b", "main"]),
    true,
    "ensureGitRepo must detect the repo, then run git init -b main",
  );
  strictEqual(ctx.git.notARepo, false, "git init turns the mock into a repository");
  const callsAfterInit = ctx.git.calls.length;
  const existing = ensureGitRepo(ctx.root);
  strictEqual(existing.created, false, "ensureGitRepo must leave an existing repository alone");
  strictEqual(
    ctx.git.calls.length,
    callsAfterInit + 1,
    "an existing repository only answers the rev-parse",
  );
  strictEqual(existing.gitError, undefined, "no git error inside a repository");
}

async function stageHooks(ctx: StageContext): Promise<void> {
  const result = await installHooks(ctx.root);
  strictEqual(result.hooksPathConfigured, true, "installHooks must configure core.hooksPath");
  deepStrictEqual(
    result.written,
    HOOK_NAMES.map((name) => `${HOOKS_DIR}/${name}`),
  );
  for (const name of HOOK_NAMES) {
    const launcher = readFileSync(join(ctx.root, HOOKS_DIR, name), "utf8");
    strictEqual(
      launcher.startsWith("#!/usr/bin/env node"),
      true,
      `${name} must be a node launcher`,
    );
    assertIncludes(launcher, `dist/bin/${name}.js`, `${name} must delegate to lib-easy`);
  }

  // The per-hook bins: the wrappers stay unloaded logic-wise, the commit-msg
  // core answers with the parser verdict on the message file.
  strictEqual(typeof runCommitMsgBin, "function", "the commit-msg bin exports run");
  strictEqual(typeof runPreCommitBin, "function", "the pre-commit bin exports run");
  strictEqual(typeof runPrePushBin, "function", "the pre-push bin exports run");
  await ctx.fixture.write("bad-message.txt", "not a conventional message\n");
  await ctx.fixture.write("good-message.txt", "feat: add the pipeline\n");
  const rejectedConsole = fakeConsole();
  strictEqual(
    await commitMsgHook(ctx.root, ["bad-message.txt"], rejectedConsole),
    1,
    "commit-msg must reject a bad message",
  );
  assertIncludes(
    rejectedConsole.err.join(""),
    "commit-msg: rejected",
    "the rejection is explained on the given stderr",
  );
  const noFileConsole = fakeConsole();
  strictEqual(
    await commitMsgHook(ctx.root, [], noFileConsole),
    1,
    "commit-msg without a message file refuses",
  );
  assertIncludes(noFileConsole.err.join(""), "needs the message file path");
  const acceptedConsole = fakeConsole();
  strictEqual(
    await commitMsgHook(ctx.root, ["good-message.txt"], acceptedConsole),
    0,
    "commit-msg must accept a good message",
  );
  strictEqual(acceptedConsole.err.length, 0, "an accepted message prints nothing");
  await rm(join(ctx.root, "bad-message.txt"), { force: true });
  await rm(join(ctx.root, "good-message.txt"), { force: true });
  strictEqual(readHooksPath(ctx.root), HOOKS_DIR, "readHooksPath must read the config back");
  assertIncludes(
    ctx.git.calls.at(-1)?.join(" ") ?? "",
    "config core.hooksPath",
    "installHooks must run git config through the mock",
  );

  // Unset and re-set core.hooksPath through the mock's config surface.
  ctx.git.capture(["config", "--unset", "core.hooksPath"], ctx.root);
  strictEqual(readHooksPath(ctx.root), null, "an unset hooksPath reads back as null");
  await installHooks(ctx.root);
  strictEqual(readHooksPath(ctx.root), HOOKS_DIR);

  // Outside a repository installHooks reports the git error instead of throwing.
  ctx.git.notARepo = true;
  const failed = await installHooks(ctx.root);
  strictEqual(failed.hooksPathConfigured, false, "git config must fail outside a repository");
  assertIncludes(failed.gitError ?? "", "not a git repository", "the git error must surface");
  strictEqual(readHooksPath(ctx.root), null, "readHooksPath must answer null outside a repository");
  ctx.git.notARepo = false;
}

function stageCommitLint(): void {
  // One grammar, one pass: every rejected message answers with a null commit
  // and a positioned problem naming its rule.
  const rejected: [message: string, rule: string][] = [
    ["", "commit message is empty"],
    ["\n\nx", "commit message is empty"],
    ["not a conventional message", "Conventional Commits standard"],
    ["no colon here", "Conventional Commits standard"],
    ["add: no such type", "valid commit type"],
    ["feat(123): numeric scope", "is not a valid noun"],
    ["feat(): no", "scope in parentheses must not be empty"],
    ["fix:no space", "needs a space after the colon"],
    ["feat:x", "needs a space after the colon"],
    ["fix:  two spaces", "needs only 1 space after the colon"],
    ["feat:", "needs a description after the colon"],
    ["feat: ", "needs a description after the colon"],
    ["feat: two\nlines", "line after commit header must be empty"],
  ];
  for (const [message, rule] of rejected) {
    const { commit, problems } = parseCommitMessage(message);
    strictEqual(
      commit === null && problems.length > 0,
      true,
      `the grammar must reject "${message}"`,
    );
    assertIncludes(problems[0]?.message ?? "", rule, `"${message}" must be rejected with its rule`);
  }
  for (const message of ["feat: ok", "fix(scope)!: breaking", "chore: fine\n\nbody paragraph"]) {
    const { commit, problems } = parseCommitMessage(message);
    deepStrictEqual(problems, [], `"${message}" must lint clean`);
    strictEqual(commit !== null, true, `"${message}" must parse`);
  }
  const formatted = formatProblems(parseCommitMessage("fix:no space").problems);
  match(formatted, LINE_COL, "formatProblems must render line:col positions");
  strictEqual(commitMessageProblem("feat: fine"), null, "valid messages report no problem");

  // The body and footer grammar: footer shapes and continuation lines.
  const parsed = parseCommitMessage(
    "feat(api)!: drop the flags\n\na body line\n\nBREAKING CHANGE: gone\nRefs #123\ncontinued value\n",
  );
  const commit = parsed.commit;
  strictEqual(parsed.problems.length, 0);
  strictEqual(commit?.type, "feat");
  strictEqual(commit?.scope, "api");
  strictEqual(commit?.breaking, true);
  strictEqual(commit?.description, "drop the flags");
  strictEqual(commit?.body, "a body line");
  deepStrictEqual(
    commit?.footers,
    [
      { token: "BREAKING CHANGE", value: "gone" },
      { token: "Refs", value: "#123\ncontinued value" },
    ],
    "footers must parse with continuation lines",
  );
  const footerLookalike = parseCommitMessage("feat: body\n\nnot a footer token: stays body");
  strictEqual(footerLookalike.commit?.body, "not a footer token: stays body");
  strictEqual(footerLookalike.commit?.footers.length, 0, "a footer-like body line stays body text");
  const breakingFooter = parseCommitMessage("feat!: x\n\nBREAKING-CHANGE: other token");
  strictEqual(breakingFooter.commit?.breaking, true, "BREAKING-CHANGE also marks breaking");
}

async function stageCli(): Promise<void> {
  // The empty command is the help: the running version on its own line, then
  // the usage. The dedicated help and version commands are gone.
  const bare = fakeConsole();
  strictEqual(await runCli([], bare), 0, "the empty command must succeed as the help");
  const bareText = bare.out.join("");
  assertIncludes(bareText, `lib-easy@${libEasyVersion()}`, "help names the running version");
  assertIncludes(bareText, "usage: lib-easy <command>", "help prints the usage");
  assertIncludes(bareText, "coverage    run the tests with coverage", "usage lists coverage");
  const helped = fakeConsole();
  strictEqual(await runCli(["check", "--help"], helped), 0, "--help prints the usage");
  assertIncludes(
    helped.out.join(""),
    `lib-easy@${libEasyVersion()}`,
    "--help also names the version",
  );
  for (const gone of ["help", "version"]) {
    const unknown = fakeConsole();
    strictEqual(await runCli([gone], unknown), 1, `"${gone}" is no longer a command`);
    assertIncludes(unknown.err.join(""), `unknown command "${gone}"`);
  }
  const args = fakeConsole();
  strictEqual(await runCli(["check", "extra"], args), 1, "commands take no arguments");
  assertIncludes(args.err.join(""), '"check" takes no arguments');
}

async function stagePrecommit(ctx: StageContext): Promise<void> {
  // Glob and pipeline helpers: the dialect, normalisation, merging and escaping.
  strictEqual(normalizeGlob("a/**"), "**/a/**");
  strictEqual(normalizeGlob("**/a"), "**/a");
  strictEqual(normalizeGlob("/a"), "a");
  strictEqual(globToRegex("**/lib/*.ts").test("lib/index.ts"), true);
  strictEqual(globToRegex("**/lib/*.ts").test("lib/nested/index.ts"), false);
  strictEqual(globToRegex("**/{lib,src}/**").test("lib/nested/a.ts"), true);
  strictEqual(globToRegex("**/{lib,src}/**").test("docs/a.ts"), false);
  strictEqual(globToRegex("a{b").test("a{b"), true, "an unterminated brace set stays literal");
  strictEqual(shellEscape("plain/path-1.ts"), "'plain/path-1.ts'", "dots are not shell-safe");
  strictEqual(shellEscape("safe-path_1"), "safe-path_1");
  strictEqual(shellEscape("it's"), "'it'\\''s'");

  const pipelines = instructionsToPipelines(
    [
      ["lib/**", "fmt", "lint"],
      ["src/**", "fmt"],
      ["docs/**", "lint"],
    ],
    ["lib/a.ts", "src/b.ts", "docs/c.ts", "other/d.ts"],
  );
  strictEqual(pipelines.length, 1, "supersequence commands share one pipeline");
  deepStrictEqual(pipelines[0]?.commands, ["fmt", "lint", "git add"]);
  const steps = new Map(
    pipelines[0]?.entries.map((entry) => [entry.filePath, [...entry.steps].sort()]),
  );
  deepStrictEqual(steps.get("lib/a.ts"), [0, 1, 2]);
  deepStrictEqual(steps.get("src/b.ts"), [0, 2]);
  deepStrictEqual(steps.get("docs/c.ts"), [1, 2]);
  strictEqual(steps.has("other/d.ts"), false, "non-matching files join no pipeline");

  // The staged-file pipelines against the fixture, through the mock's index.
  const basePkg = await readPkg(ctx.root);
  const withPrecommit = async (precommit: unknown): Promise<void> => {
    await writePkg(ctx.root, { ...basePkg, precommit });
  };

  for (const invalid of ["not an array", [["lib/**"]], [["lib/**", 42]]]) {
    await withPrecommit(invalid);
    strictEqual(
      await runPrecommit(ctx.root, fakeConsole()),
      1,
      `precommit must refuse the malformed config ${JSON.stringify(invalid)}`,
    );
  }
  Reflect.deleteProperty(basePkg, "precommit");
  await writePkg(ctx.root, basePkg);
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    0,
    "no precommit config means nothing to do",
  );

  await writeFile(join(ctx.root, "package.json"), "not json\n");
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    1,
    "an unreadable package.json must fail the pipeline",
  );
  await writePkg(ctx.root, basePkg);

  ctx.git.stagedFiles = [];
  strictEqual(await runPrecommit(ctx.root, fakeConsole()), 0, "nothing staged means nothing to do");
  await withPrecommit([["lib/**", MARKER_COMMAND]]);
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    0,
    "nothing staged runs no commands even with a config",
  );

  await withPrecommit([["lib/**", MARKER_COMMAND]]);
  ctx.git.stagedFiles = ["docs/readme.md"];
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    0,
    "files matching no glob run no commands",
  );
  strictEqual(
    existsSync(join(ctx.root, "marker.txt")),
    false,
    "no glob match must not run the command",
  );

  ctx.git.stagedFiles = ["lib/index.ts", "lib/index.test.ts"];
  strictEqual(await runPrecommit(ctx.root, fakeConsole()), 0, "the marker pipeline must pass");
  strictEqual(
    readFileSync(join(ctx.root, "marker.txt"), "utf8"),
    "ran",
    "the pipeline must run for real",
  );
  deepStrictEqual(
    ctx.git.shellCalls.at(-1),
    ["lib/index.ts", "lib/index.test.ts"],
    "the appended git add must re-stage through the mock",
  );
  await rm(join(ctx.root, "marker.txt"), { force: true });

  // Argv chunking: a staged path longer than the command budget splits the run.
  await withPrecommit([["lib/**", APPEND_COMMAND]]);
  ctx.git.stagedFiles = ["lib/index.ts", `lib/${"x".repeat(130_000)}`];
  strictEqual(await runPrecommit(ctx.root, fakeConsole()), 0, "the chunked pipeline must pass");
  strictEqual(readFileSync(join(ctx.root, "marker.txt"), "utf8"), "xx", "each chunk runs once");
  await rm(join(ctx.root, "marker.txt"), { force: true });

  // A failing pipeline command blocks the commit.
  await withPrecommit([["lib/**", 'node -e "process.exit(7)"']]);
  ctx.git.stagedFiles = ["lib/index.ts"];
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    1,
    "a failing pipeline command must fail",
  );

  // git diff failing (no repository) fails the pipeline.
  ctx.git.notARepo = true;
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    1,
    "precommit must fail when git diff fails",
  );
  ctx.git.notARepo = false;

  await withPrecommit([["lib/**", MARKER_COMMAND]]);
  ctx.git.stagedFiles = ["lib/index.ts"];
  await rm(join(ctx.root, "marker.txt"), { force: true });
  strictEqual(
    await runPrecommit(ctx.root, fakeConsole()),
    0,
    "the pipeline must pass again after the failures",
  );
}

async function stageCheck(ctx: StageContext): Promise<void> {
  const root = ctx.root;

  // Layout violations, each reported by name.
  await ctx.fixture.write("stray.test.ts", "export const stray = true;\n");
  await ctx.fixture.write(".scripts/helpers.ts", "export const helper = true;\n");
  let problems = await checkLayout(root);
  assertIncludes(
    problems.join("\n"),
    "stray.test.ts: test files must live under lib/",
    "stray root tests are violations",
  );
  assertIncludes(
    problems.join("\n"),
    ".scripts: .scripts folders are not allowed",
    ".scripts folders are violations",
  );
  await rm(join(root, "stray.test.ts"), { force: true });
  await rm(join(root, ".scripts"), { recursive: true, force: true });

  await ctx.fixture.write("cli/bad.ts", "export const notAnExportFrom = 1;\n");
  problems = await checkLayout(root);
  assertIncludes(
    problems.join("\n"),
    'cli/bad.ts: only "export ... from" statements are allowed',
    "cli entrypoints may only re-export",
  );
  await rm(join(root, "cli", "bad.ts"), { force: true });

  const empty = await ctx.temp();
  deepStrictEqual(await checkLayout(empty.root), ["no entrypoint found: add cli/*.ts or lib/*.ts"]);

  deepStrictEqual(await checkLayout(root), [], "the fixture layout must be clean");

  // The aggregate: a failing consumer test fails the tests check, the others pass.
  await ctx.fixture.write("lib/broken.test.ts", BROKEN_TEST);
  let outcomes = await runAllChecks(root);
  assertIncludes(
    errorMessage(failingOutcome(outcomes, "tests")),
    "deliberately broken",
    "a failing consumer test must fail the aggregate",
  );
  for (const name of ["layout", "typecheck", "lint"]) {
    strictEqual(
      outcomes.find((outcome) => outcome.name === name)?.error,
      null,
      `"${name}" must still pass with only a broken test`,
    );
  }
  await rm(join(root, "lib", "broken.test.ts"), { force: true });

  outcomes = await runAllChecks(root);
  for (const outcome of outcomes) {
    strictEqual(outcome.error, null, `check "${outcome.name}" must pass on the clean fixture`);
  }

  // A type error fails the typecheck; a formatting violation fails the lint.
  await ctx.fixture.write("lib/typeBroken.ts", 'export const broken: number = "nope";\n');
  outcomes = await runAllChecks(root);
  assertIncludes(
    errorMessage(failingOutcome(outcomes, "typecheck")),
    "typeBroken",
    "the typecheck must name the file",
  );
  await rm(join(root, "lib", "typeBroken.ts"), { force: true });
  await ctx.fixture.write("lib/formatBroken.ts", "export const spaced:number=1;\n");
  outcomes = await runAllChecks(root);
  failingOutcome(outcomes, "lint");
  await rm(join(root, "lib", "formatBroken.ts"), { force: true });

  // Missing configs refuse up front.
  const configless = await ctx.temp();
  const missing = await runAllChecks(configless.root);
  strictEqual(
    missing.find((outcome) => outcome.name === "typecheck")?.error !== null,
    true,
    "typecheck needs tsconfig.json",
  );
  strictEqual(
    missing.find((outcome) => outcome.name === "lint")?.error !== null,
    true,
    "lint needs biome.json",
  );

  // A failing check leaves the aggregate failing only until it is fixed.
  outcomes = await runAllChecks(root);
  for (const outcome of outcomes) {
    strictEqual(outcome.error, null, `check "${outcome.name}" must be green again`);
  }

  // The printed aggregate answers with a process exit code on its own console.
  const cleanConsole = fakeConsole();
  strictEqual(await runChecks(root, cleanConsole), 0, "runChecks passes on the clean fixture");
  let lines = cleanConsole.out.join("");
  assertIncludes(lines, "PASS  layout", "runChecks prints one line per passing check");
  assertIncludes(lines, "check: ok", "a passing aggregate announces itself");
  await ctx.fixture.write("lib/broken.test.ts", BROKEN_TEST);
  const brokenConsole = fakeConsole();
  strictEqual(await runChecks(root, brokenConsole), 1, "runChecks fails on a broken test");
  lines = brokenConsole.out.join("");
  assertIncludes(lines, "FAIL  tests:", "runChecks names the failing check");
  assertIncludes(lines, "deliberately broken", "runChecks carries the check's output");
  assertIncludes(lines, "check: FAILED", "a failing aggregate announces itself");
  await rm(join(root, "lib", "broken.test.ts"), { force: true });
}

async function stageBuild(ctx: StageContext): Promise<void> {
  const root = ctx.root;

  const build = await buildProject(root);
  deepStrictEqual(build.entrypoints, ["cli/index.ts"]);
  deepStrictEqual(build.bins, ["dist/bin/demo-lib.js"]);
  for (const file of ["dist/cli/index.js", "dist/lib/index.js", "dist/lib/index.d.ts"]) {
    strictEqual(existsSync(join(root, file)), true, `build must emit ${file}`);
  }
  const binPath = join(root, "dist", "bin", "demo-lib.js");
  strictEqual(
    readFileSync(binPath, "utf8").startsWith("#!/usr/bin/env node"),
    true,
    "bins must be executable scripts",
  );
  const binRun = capture(process.execPath, [binPath]);
  strictEqual(binRun.status, 0, `${binRun.stdout}${binRun.stderr}`);
  strictEqual(binRun.stdout, "todo: implement the cli\n");

  // An entrypoint that does not export run generates no bin of its own.
  await ctx.fixture.write("cli/noRun.ts", 'export { greet } from "../lib/index.ts";\n');
  deepStrictEqual(
    (await buildProject(root)).bins,
    ["dist/bin/demo-lib.js"],
    "only entrypoints exporting run generate bins",
  );
  await rm(join(root, "cli", "noRun.ts"), { force: true });
  await rm(join(root, "dist", "cli", "noRun.js"), { force: true });
  await rm(join(root, "dist", "cli", "noRun.d.ts"), { force: true });

  // A source error surfaces the tsc output.
  await ctx.fixture.write("lib/sourceBroken.ts", 'export const broken: number = "nope";\n');
  await rejects(() => buildProject(root), BUILD_FAILED);
  await rm(join(root, "lib", "sourceBroken.ts"), { force: true });

  // Without tsconfig.build.json the build refuses; without cli/ there are no bins.
  const bare = await ctx.temp();
  await rejects(() => buildProject(bare.root), NO_BUILD_CONFIG);
  const libOnly = await ctx.temp();
  await miniConsumer(
    libOnly,
    `${JSON.stringify({ name: "lib-only", version: "0.1.0", type: "module" }, null, 2)}\n`,
  );
  const noCli = await buildProject(libOnly.root);
  deepStrictEqual(noCli.bins, [], "a lib without cli needs no bin");
  strictEqual(
    existsSync(join(libOnly.root, "dist", "lib", "index.js")),
    true,
    "the lib still compiles",
  );

  // A non-index entrypoint is named after its file, and a nameless package
  // still builds (its bins just carry the empty package name).
  await ctx.fixture.write("cli/extra.ts", 'export { run } from "../lib/cli/run.ts";\n');
  const extra = await buildProject(root);
  deepStrictEqual(
    [...extra.bins].sort(),
    ["dist/bin/demo-lib.js", "dist/bin/extra.js"],
    "each entrypoint exporting run gets its own bin",
  );
  await rm(join(root, "cli", "extra.ts"), { force: true });
  const namelessRoot = await ctx.temp();
  await miniConsumer(namelessRoot, '{ "type": "module" }\n');
  deepStrictEqual(
    (await buildProject(namelessRoot.root)).bins,
    [],
    "a nameless lib-only package generates no bin",
  );
}

async function stageChangelog(ctx: StageContext): Promise<void> {
  // Semver helpers, on pure values first.
  deepStrictEqual(parseVersion("1.2.3"), { major: 1, minor: 2, patch: 3 });
  deepStrictEqual(parseVersion("1.2.3-beta.1"), { major: 1, minor: 2, patch: 3, suffix: "beta.1" });
  strictEqual(parseVersion("not-a-version"), null);
  strictEqual(versionToString({ major: 0, minor: 2, patch: 1 }), "0.2.1");
  strictEqual(versionToString({ major: 1, minor: 0, patch: 0, suffix: "beta" }), "1.0.0-beta");
  strictEqual(
    isFirstBefore({ major: 1, minor: 2, patch: 3 }, { major: 2, minor: 0, patch: 0 }),
    true,
  );
  strictEqual(
    isFirstBefore({ major: 1, minor: 2, patch: 3 }, { major: 1, minor: 3, patch: 0 }),
    true,
  );
  strictEqual(
    isFirstBefore({ major: 1, minor: 2, patch: 3 }, { major: 1, minor: 2, patch: 4 }),
    true,
  );
  strictEqual(
    isFirstBefore({ major: 1, minor: 2, patch: 3 }, { major: 1, minor: 2, patch: 3 }),
    false,
  );
  strictEqual(
    isFirstBefore(
      { major: 1, minor: 0, patch: 0, suffix: "beta" },
      { major: 1, minor: 0, patch: 0 },
    ),
    true,
    "a prerelease sorts before its release",
  );
  deepStrictEqual(nextVersion(NEW_VERSION, "patch"), { major: 0, minor: 1, patch: 0 });
  deepStrictEqual(nextVersion({ major: 0, minor: 0, patch: 5 }, "minor"), {
    major: 0,
    minor: 1,
    patch: 0,
  });
  deepStrictEqual(nextVersion({ major: 1, minor: 2, patch: 3 }, "patch"), {
    major: 1,
    minor: 2,
    patch: 4,
  });
  deepStrictEqual(nextVersion({ major: 1, minor: 2, patch: 3 }, "minor"), {
    major: 1,
    minor: 3,
    patch: 0,
  });
  deepStrictEqual(nextVersion({ major: 1, minor: 2, patch: 3 }, "major"), {
    major: 2,
    minor: 0,
    patch: 0,
  });
  deepStrictEqual(nextVersion({ major: 1, minor: 0, patch: 0, suffix: "beta" }, "patch"), {
    major: 1,
    minor: 0,
    patch: 0,
  });

  // Conventional commit classification.
  strictEqual(latestVersionTag(["v0.2.0", "nope", "v10.0.0", "v9.0.0"]) !== null, true);
  deepStrictEqual(latestVersionTag(["v0.2.0", "v10.0.0", "v9.0.0"]), {
    major: 10,
    minor: 0,
    patch: 0,
  });
  strictEqual(latestVersionTag(["nope"]), null);
  const data = buildRelease({ major: 1, minor: 2, patch: 3 }, [
    { hash: "a", message: "feat: a feature", semver: "minor" },
    { hash: "b", message: "fix: a fix", semver: "patch" },
    { hash: "c", message: "feat!: a break", semver: "major" },
    { hash: "d", message: "not conventional", semver: "unknown" },
  ]);
  deepStrictEqual(data.next, { major: 2, minor: 0, patch: 0 });
  deepStrictEqual(
    data.majors.map((commit) => commit.message),
    ["feat!: a break"],
  );
  deepStrictEqual(
    data.minors.map((commit) => commit.message),
    ["feat: a feature"],
  );
  deepStrictEqual(
    data.patches.map((commit) => commit.message),
    ["fix: a fix", "unknown: not conventional"],
  );
  match(
    renderReleaseMarkdown(data),
    RELEASE_NOTES_SECTIONS,
    "release notes render breaking, features and other sections",
  );
  strictEqual(
    renderReleaseMarkdown(buildRelease({ major: 0, minor: 0, patch: 0 }, [])),
    "",
    "no commits render no notes",
  );

  // Changelog collection from a scripted repository, through the spawn seam:
  // the collector runs unmodified against an in-memory git.
  const scriptedGit = new MockGit({
    commits: [
      "feat: initial project",
      "fix(pipeline): correct the marker step",
      "Merge branch 'other' into main",
    ],
  });
  scriptedGit.createTag("v0.1.0");
  scriptedGit.commit("feat: add a thing");
  scriptedGit.commit(
    "feat!: change the default output\n\nBREAKING CHANGE: the default output changed",
  );
  scriptedGit.commit("feat(footer)!: drop the legacy flags\n\nBREAKING-CHANGE: the flags are gone");
  scriptedGit.commit("chore: reference an issue\n\na body line\n\nRefs #123");
  scriptedGit.commit("Merge pull request #7 from other");
  scriptedGit.commit("feat!: solo break without a footer");
  const scripted = new ProcessRouter(scriptedGit, new MockNpm());
  useProcessExecutor(scripted);
  try {
    const input = await collectCommitsSinceTag(ctx.root);
    strictEqual(input.tag, "v0.1.0");
    const messages = input.entries.map((entry) => entry.commit.description);
    deepStrictEqual(messages, [
      "solo break without a footer",
      "reference an issue",
      "drop the legacy flags",
      "change the default output",
      "add a thing",
    ]);
    strictEqual(
      input.entries[0]?.breakingReason,
      "solo break without a footer",
      "a breaking change without a footer carries its description",
    );
    strictEqual(input.entries[2]?.breakingReason, "the flags are gone");
    strictEqual(input.entries[3]?.breakingReason, "the default output changed");
    strictEqual(input.entries[1]?.breakingReason, null);
    deepStrictEqual(input.entries[1]?.commit.footers, [{ token: "Refs", value: "#123" }]);

    const section = renderChangelog(input);
    match(section, FEATURES_SECTION, "sections render breaking features first");
    assertIncludes(section, "- add a thing", "features must list");
    assertIncludes(
      section,
      "- **footer:** drop the legacy flags: the flags are gone",
      "breaking lines carry the reason",
    );
    strictEqual(
      section.includes("- **pipeline:** correct the marker step"),
      false,
      "the pre-tag fix is out of range",
    );
    strictEqual(
      section.includes("### Bug Fixes"),
      false,
      "no fixes in range means no fixes section",
    );

    // Git failures surface as errors, not silent empty sections.
    scriptedGit.logFails = true;
    throws(() => collectCommitsSinceTag(ctx.root), GIT_LOG_FAILED);
    throws(() => getCommitsSinceLastTag(ctx.root), GIT_LOG_FAILED);
    scriptedGit.logFails = false;
    scriptedGit.tagFails = true;
    throws(() => getCommitsSinceLastTag(ctx.root), GIT_TAG_FAILED);
    scriptedGit.tagFails = false;

    // The writer, against the fixture with the scripted repo.
    await rm(join(ctx.root, "CHANGELOG.md"), { force: true });
    await writeChangelogSection(ctx.root, UNRELEASED_HEADING);
    const changelog = await readFile(join(ctx.root, "CHANGELOG.md"), "utf8");
    assertIncludes(changelog, UNRELEASED_HEADING, "writeChangelogSection must write the file");
    assertIncludes(changelog, "- add a thing", "the section must carry the commits");
    await writeChangelogSection(ctx.root, "## v0.2.0");
    const released = await readFile(join(ctx.root, "CHANGELOG.md"), "utf8");
    strictEqual(
      released.indexOf("## v0.2.0") < released.indexOf(UNRELEASED_HEADING),
      true,
      "the released section is inserted above the unreleased one",
    );
    assertIncludes(released, "## v0.2.0", "the released heading is written");
  } finally {
    useProcessExecutor(ctx.router);
  }

  // Composition: fresh file, insert-after-title, replace-the-section.
  strictEqual(
    composeChangelog(null, "body"),
    `# Changelog\n\n${UNRELEASED_HEADING}\n\nbody\n`,
    "a fresh changelog gets a title",
  );
  assertIncludes(
    composeChangelog("# Title\n\nold content\n", "body"),
    `# Title\n\n${UNRELEASED_HEADING}\n\nbody\n\nold content`,
    "an existing section is inserted after the title",
  );
  strictEqual(
    composeChangelog("# Title\n\n## Unreleased\n\nstale\n\n## v0.1.0\n\nold\n", "fresh"),
    "# Title\n\n## Unreleased\n\nfresh\n\n## v0.1.0\n\nold\n",
    "the unreleased section is replaced in place",
  );
  strictEqual(
    composeChangelog("no title here\n", "body"),
    `${UNRELEASED_HEADING}\n\nbody\n\nno title here\n`,
    "a changelog without a title gets the section first",
  );
  strictEqual(
    composeChangelog("# Title\n\n", "", "## v1.2.3"),
    "# Title\n\n## v1.2.3\n\n",
    "an empty section renders the bare heading",
  );
  strictEqual(
    composeChangelog("# Title\n\n## Unreleased\n\nstale\n", "fresh"),
    "# Title\n\n## Unreleased\n\nfresh\n",
    "a trailing section is replaced up to the end of the file",
  );
}

async function stageDoctor(ctx: StageContext): Promise<void> {
  const root = ctx.root;
  const finding = async (name: string): Promise<{ ok: boolean; message: string }> => {
    const found = (await diagnose(root)).find((candidate) => candidate.name === name);
    strictEqual(found !== undefined, true, `doctor must report a "${name}" finding`);
    return { ok: found?.ok ?? false, message: found?.message ?? "" };
  };
  const biomeConfig = await readFile(join(root, "biome.json"), "utf8");
  const tsConfig = await readFile(join(root, "tsconfig.json"), "utf8");

  // A clean report on the healthy fixture: the pin is fully migrated.
  for (const name of [
    "biome extends",
    "tsconfig extends",
    "check-build",
    "git hooks",
    "migrations",
  ]) {
    const result = await finding(name);
    strictEqual(result.ok, true, `the healthy fixture must pass "${name}": ${result.message}`);
  }
  assertIncludes(
    (await finding("migrations")).message,
    "no pending migrations",
    "the healthy fixture has no pending migrations",
  );
  // An old pin reports exactly the migrations between it and the running version.
  const pinned = await ctx.temp();
  await pinned.write("package.json", '{ "devDependencies": { "lib-easy": "^0.0.0" } }\n');
  const pinnedFinding = (await diagnose(pinned.root)).find((entry) => entry.name === "migrations");
  const running = libEasyVersion();
  const expected = await pendingMigrations("0.0.0", running);
  strictEqual(pinnedFinding !== undefined, true, "doctor must report a migrations finding");
  assertIncludes(
    pinnedFinding?.message ?? "",
    `${expected.length} pending migration(s)`,
    "an old pin reports the pending count",
  );
  assertIncludes(
    pinnedFinding?.message ?? "",
    "run `lib-easy upgrade`",
    "the pending report names the fix",
  );

  // Broken configs, each reported and restored.
  for (const broken of ["{}\n", '{ "extends": ["other/biome.json"] }\n']) {
    await writeFile(join(root, "biome.json"), broken);
    const result = await finding("biome extends");
    strictEqual(result.ok, false, "biome must extend lib-easy's config");
  }
  await writeFile(join(root, "biome.json"), '{ "extends": "lib-easy/biome.json" }\n');
  strictEqual((await finding("biome extends")).ok, true, "a string extends also counts");
  await rm(join(root, "biome.json"), { force: true });
  assertIncludes(
    (await finding("biome extends")).message,
    "biome.json is missing",
    "a missing config is reported",
  );
  await writeFile(join(root, "biome.json"), "42\n");
  strictEqual(
    (await finding("biome extends")).ok,
    false,
    "a non-object config cannot extend anything",
  );
  await writeFile(join(root, "biome.json"), biomeConfig);

  await writeFile(join(root, "tsconfig.json"), '{ "extends": "other/tsconfig.json" }\n');
  strictEqual(
    (await finding("tsconfig extends")).ok,
    false,
    "tsconfig must extend lib-easy's config",
  );
  await rm(join(root, "tsconfig.json"), { force: true });
  assertIncludes(
    (await finding("tsconfig extends")).message,
    "tsconfig.json is missing",
    "a missing tsconfig is reported",
  );
  await writeFile(join(root, "tsconfig.json"), tsConfig);

  // The check-build tripwire, in both broken shapes.
  const pkg = await readPkg(root);
  await writePkg(root, { ...pkg, scripts: { ...pkg.scripts, "check-build": "exit 1" } });
  assertIncludes((await finding("check-build")).message, "tripwire", "the tripwire is reported");
  const noCheckBuild = structuredClone(pkg);
  Reflect.deleteProperty(noCheckBuild.scripts ?? {}, "check-build");
  await writePkg(root, noCheckBuild);
  assertIncludes(
    (await finding("check-build")).message,
    'must include a project-specific "check-build"',
    "a missing check-build is reported",
  );
  await writePkg(root, pkg);

  // Hooks: unset, wrong, and pointing at missing files.
  ctx.git.hooksPath = null;
  assertIncludes(
    (await finding("git hooks")).message,
    "core.hooksPath is not set",
    "an unset hooks path is reported",
  );
  ctx.git.hooksPath = "somewhere-else";
  assertIncludes(
    (await finding("git hooks")).message,
    `expected "${HOOKS_DIR}"`,
    "a wrong hooks path is reported",
  );
  ctx.git.hooksPath = HOOKS_DIR;
  await rm(join(root, HOOKS_DIR), { recursive: true, force: true });
  strictEqual((await finding("git hooks")).ok, false, "the hooks files must exist");
  await installHooks(root);
  strictEqual((await finding("git hooks")).ok, true, "reinstalling the hooks heals the report");

  // The lib-easy repo itself is exempt from the extends findings.
  const self = await diagnose(libEasyRoot());
  for (const name of ["biome extends", "tsconfig extends"]) {
    const result = self.find((candidate) => candidate.name === name);
    strictEqual(result?.ok, true, `the repo itself must pass "${name}"`);
    assertIncludes(
      result?.message ?? "",
      "lib-easy package itself",
      "the self case has its own message",
    );
  }
}

async function stageUpgrade(ctx: StageContext): Promise<void> {
  const root = ctx.root;

  // Version comparison and migration selection boundaries.
  strictEqual(compareVersions("1.2.3", "1.2.3"), 0);
  strictEqual(compareVersions("1.2.3", "1.2.4") < 0, true);
  strictEqual(compareVersions("2.0.0", "1.9.9") > 0, true);
  const options: TemplateOptions = { name: "demo-lib", libEasyVersion: "0.3.0" };
  deepStrictEqual(
    (await pendingMigrations("0.3.0", "0.3.0")).map((migration) => migration.description),
    [],
    "the installed version is exclusive",
  );
  deepStrictEqual(
    (await pendingMigrations("0.0.0", "0.3.0")).map(
      (migration) => `${migration.version} ${migration.description}`,
    ),
    ["0.0.1 create tsconfig.build.json", "0.3.0 update package.json"],
    "the pending chain from 0.0.0 creates then updates",
  );
  deepStrictEqual(
    (await pendingMigrations("0.0.1", "0.3.0")).map((migration) => migration.description),
    ["update package.json"],
    "the build config is not pending from 0.0.1",
  );
  deepStrictEqual(
    await pendingMigrations("0.3.0", "0.2.0"),
    [],
    "migrations newer than the running version are not pending",
  );

  // The installed version, from every manifest shape.
  strictEqual(
    await installedLibEasyVersion((await ctx.temp()).root),
    null,
    "no package.json means no version",
  );
  const noDep = await ctx.temp();
  await noDep.write("package.json", '{ "name": "no-dep" }\n');
  strictEqual(
    await installedLibEasyVersion(noDep.root),
    null,
    "no lib-easy dependency means no version",
  );
  const depsOnly = await ctx.temp();
  await depsOnly.write("package.json", '{ "dependencies": { "lib-easy": "^0.9.9" } }\n');
  strictEqual(
    await installedLibEasyVersion(depsOnly.root),
    "0.9.9",
    "dependencies also carry the version",
  );
  const weirdRange = await ctx.temp();
  await weirdRange.write("package.json", '{ "devDependencies": { "lib-easy": "workspace:*" } }\n');
  strictEqual(
    await installedLibEasyVersion(weirdRange.root),
    null,
    "a range without a version pins nothing",
  );

  // The fixture: fully migrated, so rerunning the whole chain changes nothing.
  strictEqual(await installedLibEasyVersion(root), "0.3.0");
  strictEqual(
    existsSync(join(root, "tsconfig.build.json")),
    true,
    "the fixture already has the build config",
  );
  deepStrictEqual(
    await runPendingMigrations(root, "0.0.0", "0.3.0", options),
    [],
    "an already-migrated project is left alone",
  );

  // A legacy project: the build config is created, then package.json gains the
  // keys the 0.3.0 template adds, keeping everything the project defines.
  const legacy = await ctx.temp();
  await legacy.write(
    "package.json",
    '{ "name": "legacy-lib", "devDependencies": { "lib-easy": "^0.0.0" } }\n',
  );
  const legacyOptions: TemplateOptions = { name: "legacy-lib", libEasyVersion: "0.3.0" };
  deepStrictEqual(
    await runPendingMigrations(legacy.root, "0.0.0", "0.3.0", legacyOptions),
    ["0.0.1: tsconfig.build.json", "0.3.0: package.json"],
    "the legacy chain creates then updates",
  );
  const legacyPkg = await readPkg(legacy.root);
  strictEqual(legacyPkg.name, "legacy-lib", "the update keeps the project's own fields");
  strictEqual(legacyPkg.devDependencies?.["lib-easy"], "^0.0.0");
  deepStrictEqual(legacyPkg.allowScripts, { "lib-easy": "*" });
  strictEqual(legacyPkg.scripts?.coverage, "lib-easy coverage");
  strictEqual(legacyPkg.scripts?.prepublishOnly, "lib-easy pre-publish");
  strictEqual(legacyPkg.scripts?.build, undefined, "only template additions are merged");
  deepStrictEqual(
    await runPendingMigrations(legacy.root, "0.0.0", "0.3.0", legacyOptions),
    [],
    "the migrated project is stable",
  );

  // An empty allowScripts object lacks the nested key, so it merges back in.
  await writePkg(legacy.root, { ...legacyPkg, allowScripts: {} });
  deepStrictEqual(
    await runPendingMigrations(legacy.root, "0.0.0", "0.3.0", legacyOptions),
    ["0.3.0: package.json"],
    "a nested missing key is merged",
  );
  deepStrictEqual((await readPkg(legacy.root)).allowScripts, { "lib-easy": "*" });

  // apply is defensive: nothing left to add answers with no touched paths.
  const updateEntry = (await migrations()).find(
    (migration) => migration.description === "update package.json",
  );
  strictEqual(updateEntry !== undefined, true, "the registry carries the package.json update");
  deepStrictEqual(await updateEntry?.apply(legacy.root, legacyOptions), []);

  // An unparseable or non-object package.json cannot take the update.
  const unparseable = await ctx.temp();
  await unparseable.write("package.json", "not json\n");
  deepStrictEqual(
    await runPendingMigrations(unparseable.root, "0.0.0", "0.3.0", options),
    ["0.0.1: tsconfig.build.json"],
    "an unparseable manifest only takes the create migrations",
  );
  const scalar = await ctx.temp();
  await scalar.write("package.json", "42\n");
  deepStrictEqual(
    await runPendingMigrations(scalar.root, "0.2.0", "0.3.0", options),
    [],
    "a non-object manifest cannot be migrated",
  );

  // A missing package.json is written wholesale from the new template.
  const fresh = await ctx.temp();
  const freshOptions: TemplateOptions = { name: "fresh-lib", libEasyVersion: "0.3.0" };
  deepStrictEqual(
    await runPendingMigrations(fresh.root, "0.2.0", "0.3.0", freshOptions),
    ["0.3.0: package.json"],
    "a missing manifest is created from the template",
  );
  strictEqual((await readPkg(fresh.root)).name, "fresh-lib");
  strictEqual(
    (await readPkg(fresh.root)).devDependencies?.["lib-easy"],
    "^0.3.0",
    "the rendered manifest pins the running version",
  );

  // The template engine: rendering, additions, and the merge primitives.
  strictEqual(
    renderTemplate("{{name}} {{binName}} {{libEasyVersion}}", {
      name: "@scope/demo-lib",
      libEasyVersion: "0.3.0",
    }),
    "@scope/demo-lib demo-lib 0.3.0",
    "tokens render, and scopes drop from bin names",
  );
  throws(() => renderTemplate("{{nonsense}}", options), UNKNOWN_TEMPLATE_TOKEN);
  deepStrictEqual(templateAdditions({ a: 1 }, { a: 1 }), null, "identical templates add nothing");
  deepStrictEqual(
    templateAdditions({ a: 1 }, { a: 1, b: { c: 2 } }),
    { b: { c: 2 } },
    "added keys are collected recursively",
  );
  deepStrictEqual(
    templateAdditions({ a: {}, b: {} }, { a: { x: 1 }, b: { y: 2 } }),
    { a: { x: 1 }, b: { y: 2 } },
    "several nested additions collect into one additions object",
  );
  deepStrictEqual(templateAdditions("x", "y"), null, "non-objects add nothing");
  deepStrictEqual(templateAdditions([1], [1, 2]), null, "arrays never merge");
  const mergeTarget = { a: 1, nested: { keep: true } };
  strictEqual(
    mergeAdditions(mergeTarget, { nested: { added: 2 } }, true),
    true,
    "the dry run reports a missing key",
  );
  deepStrictEqual(mergeTarget, { a: 1, nested: { keep: true } }, "the dry run writes nothing");
  strictEqual(mergeAdditions(mergeTarget, { nested: { added: 2 } }, false), true);
  deepStrictEqual(mergeTarget, { a: 1, nested: { keep: true, added: 2 } });
  strictEqual(
    mergeAdditions(mergeTarget, { nested: { added: 2 } }, false),
    false,
    "nothing left to add",
  );

  // The tree walk refuses everything that is not a #.#.# directory.
  const noTree = await ctx.temp();
  await rejects(() => readTemplateTree(join(noTree.root, "missing")), NO_TEMPLATE_TREE);
  const strayDir = await ctx.temp();
  await strayDir.write("not-a-version/file.txt", "x\n");
  await rejects(() => readTemplateTree(strayDir.root), NOT_A_VERSION_DIR);
  const strayFile = await ctx.temp();
  await strayFile.write("stray.txt", "x\n");
  await rejects(() => readTemplateTree(strayFile.root), NOT_A_VERSION_DIR);
  const updatedText = await ctx.temp();
  await updatedText.writeTree({
    "0.0.0/notes.txt": "one\n",
    "0.1.0/notes.txt": "two\n",
  });
  await rejects(() => pendingMigrations("0.0.0", "0.1.0", updatedText.root), ONLY_JSON_UPDATES);
  const tokenTree = await ctx.temp();
  await tokenTree.write("0.1.0/broken.txt", "{{oops}}\n");
  const tokenTarget = await ctx.temp();
  await rejects(
    () =>
      runPendingMigrations(tokenTarget.root, "0.0.0", "0.1.0", {
        ...options,
        templatesRoot: tokenTree.root,
      }),
    UNKNOWN_TEMPLATE_TOKEN,
  );

  // Template options for an existing project: its manifest name when it has one.
  deepStrictEqual(
    await projectTemplateOptions(legacy.root),
    { name: "legacy-lib", libEasyVersion: libEasyVersion() },
    "the project name comes from its manifest",
  );
  const unnamed = await ctx.temp();
  const unnamedOptions = await projectTemplateOptions(unnamed.root);
  strictEqual(
    typeof unnamedOptions.name === "string" && unnamedOptions.name !== "",
    true,
    "a project without a manifest falls back to the directory name",
  );
  deepStrictEqual(unnamedOptions.libEasyVersion, libEasyVersion());
  const unreadable = await ctx.temp();
  await unreadable.write("package.json", "not json\n");
  strictEqual(
    (await projectTemplateOptions(unreadable.root)).name !== "",
    true,
    "an unreadable manifest keeps the directory name",
  );

  strictEqual(await updateDependencyRange(root, "0.3.0"), true, "the range must be rewritten");
  strictEqual((await readPkg(root)).devDependencies?.["lib-easy"], "^0.3.0");
  strictEqual(
    await updateDependencyRange((await ctx.temp()).root, "1.0.0"),
    false,
    "no manifest means no rewrite",
  );
  const otherDeps = await ctx.temp();
  await otherDeps.write("package.json", '{ "devDependencies": { "other": "^1.0.0" } }\n');
  strictEqual(
    await updateDependencyRange(otherDeps.root, "1.0.0"),
    false,
    "a manifest without lib-easy is left alone",
  );
  const depsGroup = await ctx.temp();
  await depsGroup.write("package.json", '{ "dependencies": { "lib-easy": "^0.0.0" } }\n');
  strictEqual(
    await updateDependencyRange(depsGroup.root, "1.2.3"),
    true,
    "dependencies ranges are rewritten too",
  );
  strictEqual(
    (
      JSON.parse(await readFile(join(depsGroup.root, "package.json"), "utf8")) as {
        dependencies?: Record<string, string>;
      }
    ).dependencies?.["lib-easy"],
    "^1.2.3",
  );
}

async function stageReleaseMatrix(ctx: StageContext): Promise<void> {
  const root = ctx.root;
  const git = ctx.git;
  const npm = ctx.npm;
  const canonical = structuredClone(ctx.consumer);
  const restore = async (): Promise<void> => {
    await writePkg(root, structuredClone(canonical));
    await writeFile(join(root, "README.md"), ctx.readme);
    await rm(join(root, "CHANGELOG.md"), { force: true });
  };
  const resetGit = (): void => {
    git.branch = "main";
    git.dirty = false;
    git.ahead = 0;
    git.behind = 0;
    git.notARepo = false;
    git.fetchFails = false;
    git.pushesToFail = 0;
    git.upstream = git.remotes.length > 0 ? `${git.remotes[0]}/main` : null;
  };
  const release = (options: {
    dryRun?: boolean;
    answer?: string;
    ask?: (prompt: string) => Promise<string>;
  }): Promise<number> => {
    ctx.logs.length = 0;
    const io = fakeConsole();
    if (options.answer !== undefined) {
      io.answer(options.answer);
    }
    const releaseOptions: ReleaseOptions = {
      dryRun: options.dryRun === true,
      log: (message) => ctx.logs.push(message),
      streams: io,
      deps: options.ask === undefined ? undefined : { ask: options.ask },
    };
    return runRelease(root, releaseOptions);
  };
  const logged = (): string => ctx.logs.join("\n");

  await restore();
  git.commits.length = 0;
  git.tags.length = 0;
  git.pushedTags.length = 0;
  git.commit("feat: initial project");
  git.commit("fix(pipeline): correct the marker step");
  git.commit("Merge pull request #1 from somewhere");
  resetGit();
  npm.realCheckBuild = (cwd) => {
    const result = capture(process.execPath, ["--test", "lib/**/*.test.ts"], { cwd });
    return Promise.resolve(result.status);
  };

  // Preconditions, each refusing with its reason.
  const bare = await ctx.temp();
  // No streams: the release defaults to the process console, and this call
  // fails before printing anything, so the runner's report stays clean.
  strictEqual(await runRelease(bare.root, { dryRun: false, log: () => undefined }), 1);
  git.notARepo = true;
  strictEqual(await release({}), 1, "publish must fail outside a repository");
  assertIncludes(logged(), "not a git repository");
  git.notARepo = false;
  git.branch = "feature";
  strictEqual(await release({}), 1, "publish must fail off main");
  assertIncludes(logged(), "can only release from main");
  git.branch = "main";
  git.dirty = true;
  strictEqual(await release({}), 1, "publish must fail on a dirty tree");
  assertIncludes(logged(), "uncommitted files");
  git.dirty = false;
  git.upstream = null;
  strictEqual(await release({}), 1, "publish must fail without an upstream");
  assertIncludes(logged(), "must track origin/main");
  git.upstream = "origin/main";
  git.ahead = 1;
  strictEqual(await release({}), 1, "publish must fail ahead of the remote");
  assertIncludes(logged(), "not level with remote");
  git.ahead = 0;
  git.behind = 1;
  strictEqual(await release({}), 1, "publish must fail behind the remote");
  git.behind = 0;
  git.fetchFails = true;
  strictEqual(await release({}), 1, "publish must fail when the fetch fails");
  assertIncludes(logged(), "git fetch failed");
  git.fetchFails = false;

  // A remote-less repo refuses the release: the release must be pushed.
  git.remotes.length = 0;
  git.upstream = null;
  strictEqual(await release({ dryRun: true }), 1, "the remote-less release must refuse");
  assertIncludes(logged(), "no git remote configured", "the missing remote is a hard precondition");
  git.remotes.push("origin");
  resetGit();

  // The per-field package.json sanity matrix.
  const sanityCases: [
    label: string,
    breakPkg: (manifest: ConsumerPackageJson) => void,
    error: string,
  ][] = [
    [
      "name",
      (manifest) => {
        Reflect.deleteProperty(manifest, "name");
      },
      "should have a name",
    ],
    [
      "files",
      (manifest) => {
        Reflect.deleteProperty(manifest, "files");
      },
      "files array",
    ],
    [
      "licence",
      (manifest) => {
        Reflect.deleteProperty(manifest, "license");
      },
      "needs a licence",
    ],
    [
      "homepage",
      (manifest) => {
        Reflect.deleteProperty(manifest, "homepage");
      },
      "homepage",
    ],
    [
      "engines",
      (manifest) => {
        Reflect.deleteProperty(manifest, "engines");
      },
      "node version",
    ],
    [
      "description",
      (manifest) => {
        Reflect.deleteProperty(manifest, "description");
      },
      "short description",
    ],
    [
      "keywords",
      (manifest) => {
        manifest.keywords = ["demo"];
      },
      "keywords",
    ],
    [
      "test script",
      (manifest) => {
        Reflect.deleteProperty(manifest.scripts ?? {}, "test");
      },
      "test script",
    ],
    [
      "build script",
      (manifest) => {
        Reflect.deleteProperty(manifest.scripts ?? {}, "build");
      },
      "build script",
    ],
    [
      "check-build script",
      (manifest) => {
        Reflect.deleteProperty(manifest.scripts ?? {}, "check-build");
      },
      "check-build",
    ],
    [
      "prepublishOnly script",
      (manifest) => {
        Reflect.deleteProperty(manifest.scripts ?? {}, "prepublishOnly");
      },
      "prepublishOnly",
    ],
  ];
  for (const [label, breakPkg, error] of sanityCases) {
    const broken = structuredClone(canonical);
    breakPkg(broken);
    await writePkg(root, broken);
    strictEqual(await release({}), 1, `publish must fail the sanity check for ${label}`);
    assertIncludes(logged(), error, `the ${label} failure must be reported`);
  }
  await writeFile(join(root, "README.md"), "too short\n");
  strictEqual(await release({}), 1, "publish must fail on a short README");
  assertIncludes(logged(), "README.md");
  await rm(join(root, "README.md"), { force: true });
  strictEqual(await release({}), 1, "publish must fail on a missing README");
  assertIncludes(logged(), "README.md");
  await restore();

  // Audit problems refuse the release.
  npm.auditVulnerable = true;
  strictEqual(await release({}), 1, "publish must fail on audit problems");
  assertIncludes(logged(), "npm audit reported problems");
  npm.auditVulnerable = false;

  // A failing git log refuses the release at the inference step.
  git.logFails = true;
  strictEqual(await release({}), 1, "publish must fail when git log fails");
  assertIncludes(logged(), "git log failed");
  git.logFails = false;

  // Nothing new since the last tag.
  git.createTag("v0.0.9");
  strictEqual(await release({}), 1, "publish must fail with no new commits");
  assertIncludes(logged(), "no new commits since the last release");
  // A tree already tagged as its own version is a prepared release: with
  // prepublishOnly wired to lib-easy, npm publish re-runs this very flow.
  git.createTag("v0.1.0");
  strictEqual(await release({}), 0, "a prepared release must proceed");
  assertIncludes(logged(), "already prepared", "the prepared release is announced");
  git.tags.length = 0;

  // A declined confirmation aborts without touching anything.
  const declined = await release({ ask: async () => "n" });
  strictEqual(declined, 1, "a declined confirmation must abort");
  assertIncludes(logged(), "release: aborted");
  strictEqual((await readPkg(root)).version, canonical.version, "the version must be untouched");
  strictEqual(git.tags.length, 0, "no tag must exist");
  strictEqual(
    hasCall(npm.calls, ["install", "--engine-strict"]),
    false,
    "nothing may be installed yet",
  );

  // A dry run plans everything and writes nothing.
  const callsBefore = git.calls.length;
  strictEqual(await release({ dryRun: true }), 0, "the dry run must plan");
  assertIncludes(logged(), "dry-run: would update the version in package.json");
  assertIncludes(logged(), "dry-run: skip npm audit");
  assertIncludes(logged(), "planned (dry run)");
  strictEqual(
    (await readPkg(root)).version,
    canonical.version,
    "the dry run must not bump the version",
  );
  strictEqual(git.tags.length, 0, "the dry run must not tag");
  const dryChangelog = existsSync(join(root, "CHANGELOG.md"))
    ? await readFile(join(root, "CHANGELOG.md"), "utf8")
    : "";
  strictEqual(
    dryChangelog.includes("## v0.1.0"),
    false,
    "the dry run must not write the release section",
  );
  strictEqual(
    git.calls.length,
    callsBefore + 4,
    "the dry run only reads status, remote, tags and the log",
  );
  strictEqual(
    git.calls.slice(callsBefore).some((call) => call[0] === "fetch"),
    false,
    "the dry run must not fetch",
  );

  // A failing check-build fails the flow after the bump; the state is restored.
  npm.checkBuild = "fail";
  strictEqual(await release({ answer: "y" }), 1, "a failing check-build must fail the release");
  assertIncludes(logged(), "failed while running: run check-build");
  strictEqual(hasCall(npm.calls, ["run", "check-build"]), true, "check-build must have run");
  strictEqual(
    (await readPkg(root)).version,
    "0.1.0",
    "the version is bumped before check-build runs",
  );
  await restore();
  npm.checkBuild = "ok";

  // A failing `git add` skips the commit step and fails the release.
  git.addFails = true;
  strictEqual(await release({ answer: "y" }), 1, "a failed git add must fail the release");
  assertIncludes(logged(), "failed while running: commit the release");
  git.addFails = false;
  resetGit();
  await restore();

  // A tag collision fails the tag step.
  git.createTag("v0.1.0");
  git.commit("feat: collide with the existing tag");
  strictEqual(await release({ answer: "y" }), 1, "an existing tag must fail the release");
  assertIncludes(logged(), "failed while running: tag v0.1.0");
  git.tags.length = 0;
  await restore();
  resetGit();

  // A failed push fails the flow; the tag exists but nothing was published.
  git.pushesToFail = 1;
  strictEqual(await release({ answer: "y" }), 1, "a failed push must fail the release");
  assertIncludes(logged(), "failed while running: push commits and tag");
  strictEqual(git.tags.includes("v0.1.0"), true, "the tag was created before the push");
  strictEqual(npm.published.length, 0, "nothing may be published after a failed push");
  git.pushesToFail = 0;
  git.tags.length = 0;
  git.pushedTags.length = 0;
  await restore();
  resetGit();

  // The first release: never published, so 0.0.0-new becomes 0.1.0.
  const npmCallsBefore = npm.calls.length;
  const gitCallsBefore = git.calls.length;
  npm.checkBuild = "real";
  strictEqual(await release({ answer: "y" }), 0, "the first release must succeed");
  assertIncludes(logged(), "release: 0.0.0-new => 0.1.0");
  assertIncludes(
    logged(),
    "prefilled GitHub release link",
    "a github homepage gets a release link",
  );
  let pkg = await readPkg(root);
  strictEqual(pkg.version, "0.1.0");
  assertIncludes(
    await readFile(join(root, "CHANGELOG.md"), "utf8"),
    "## v0.1.0",
    "the changelog must carry the section",
  );
  deepStrictEqual(git.tags, ["v0.1.0"]);
  deepStrictEqual(git.pushedTags, ["v0.1.0"]);
  for (const call of [
    ["show", "demo-lib", "version"],
    ["audit"],
    ["install", "--engine-strict"],
    ["run", "build"],
    ["run", "check-build"],
  ]) {
    strictEqual(
      hasCall(npm.calls.slice(npmCallsBefore), call),
      true,
      `npm must have run: ${call.join(" ")}`,
    );
  }
  strictEqual(
    hasCall(npm.calls.slice(npmCallsBefore), ["publish"]),
    false,
    "pre-publish must not run npm publish",
  );
  assertIncludes(logged(), "release: run npm publish when ready");
  strictEqual(npm.published.length, 0, "nothing is published by pre-publish");
  // The user publishes manually; the store records it for the next inference.
  await npm.runCommand(["publish"], root);
  deepStrictEqual(npm.published, [{ name: "demo-lib", version: "0.1.0" }]);
  strictEqual(npm.publishedVersions.get("demo-lib"), "0.1.0", "the store must record the publish");

  // A name owned by someone else on the registry refuses the release before
  // any mutation, and the whoami/owner traffic is exactly the mock's.
  npm.owners.set("demo-lib", ["someone-else"]);
  git.commit("fix: attempt a release under a foreign name");
  const foreignCallsBefore = npm.calls.length;
  strictEqual(await release({ answer: "y" }), 1, "a foreign registry name must refuse");
  assertIncludes(logged(), "already owned by someone else", "the ownership refusal is explained");
  strictEqual((await readPkg(root)).version, "0.1.0", "the version must be untouched");
  deepStrictEqual(git.tags, ["v0.1.0"], "no new tag may exist");
  strictEqual(
    hasCall(npm.calls.slice(foreignCallsBefore), ["whoami"]) &&
      hasCall(npm.calls.slice(foreignCallsBefore), ["owner", "ls", "demo-lib"]),
    true,
    "the ownership check reads whoami and the owner list",
  );
  npm.owners.delete("demo-lib");

  // A missing npm login refuses the release.
  npm.whoami = null;
  strictEqual(await release({ answer: "y" }), 1, "a missing npm login must refuse");
  assertIncludes(logged(), "not logged into npm", "the missing login is explained");
  npm.whoami = "tester";

  // A failed owner listing refuses the release.
  npm.ownerLsFails = true;
  strictEqual(await release({ answer: "y" }), 1, "a failed owner listing must refuse");
  assertIncludes(logged(), "could not read the owners", "the failed listing is explained");
  npm.ownerLsFails = false;

  for (const call of [
    ["fetch", "--all", "--prune"],
    ["add", "-A"],
    ["commit", "-m", "ci: release v0.1.0"],
    ["tag", "-a", "v0.1.0", "-m", "0.1.0"],
    ["push"],
    ["push", "origin", "v0.1.0"],
  ]) {
    strictEqual(
      hasCall(git.calls.slice(gitCallsBefore), call),
      true,
      `git must have run: ${call.join(" ")}`,
    );
  }
  const banner = "/**! demo-lib | Tester <tester@example.com> | @license MIT */";
  const releasedBin = readFileSync(join(root, "dist", "bin", "demo-lib.js"), "utf8");
  strictEqual(releasedBin.startsWith("#!/usr/bin/env node"), true, "the bin keeps its shebang");
  assertIncludes(releasedBin, banner, "the bin gets the banner after the shebang");
  strictEqual(
    readFileSync(join(root, "dist", "cli", "index.js"), "utf8").startsWith(banner),
    true,
    "the main export gets the banner",
  );
  // Banners are not injected twice, and missing targets are skipped.
  deepStrictEqual(await injectBanners(root, pkg), [], "a second injection is a no-op");
  deepStrictEqual(
    await injectBanners(root, { ...pkg, exports: { ".": "./dist/missing.js" } }),
    [],
    "missing targets are skipped",
  );
  // The pure banner shapes.
  strictEqual(bannerComment({ name: "x" }), "/**! x */");
  strictEqual(bannerComment({ name: "x", license: "MIT" }), "/**! x | @license MIT */");
  strictEqual(bannerComment({ author: "Just A Name" }), "/**! Just A Name */");
  strictEqual(
    bannerComment({ name: "x", author: { name: "N", url: "https://u" }, license: "MIT" }),
    "/**! x | N (https://u) | @license MIT */",
  );
  strictEqual(
    bannerComment({ name: "x", author: { email: "e@x" }, license: "MIT" }),
    "/**! x | <e@x> | @license MIT */",
    "an author without a name or url still renders",
  );
  // A package without bins injects only the main export, and a single-line
  // target (no newline, no shebang) is still bannered.
  const single = await ctx.temp();
  await single.write("dist/cli/index.js", "export const x = 1;");
  const singlePkg = { ...pkg, bin: undefined };
  deepStrictEqual(await injectBanners(single.root, singlePkg), ["./dist/cli/index.js"]);
  strictEqual(
    readFileSync(join(single.root, "dist", "cli", "index.js"), "utf8"),
    "/**! demo-lib | Tester <tester@example.com> | @license MIT */\nexport const x = 1;",
    "a single-line target gets the banner prepended",
  );
  // Sanity: a clean package.json reports nothing.
  deepStrictEqual(
    sanityCheckPackageJson(pkg, ctx.readme).errors,
    [],
    "the canonical package.json is releasable",
  );

  npm.checkBuild = "ok";

  // A feat release from the store: 0.1.0 => 0.2.0, with an object author.
  pkg = await readPkg(root);
  pkg.author = { name: "Tom", email: "tom@example.com", url: "https://example.com" };
  await writePkg(root, pkg);
  git.commit("feat: add an option");
  strictEqual(await release({ answer: "y" }), 0, "the second release must succeed");
  assertIncludes(logged(), "release: 0.1.0 => 0.2.0");
  strictEqual((await readPkg(root)).version, "0.2.0");
  assertIncludes(
    readFileSync(join(root, "dist", "cli", "index.js"), "utf8"),
    "/**! demo-lib | Tom <tom@example.com> (https://example.com) | @license MIT */",
    "an object author renders its banner string form",
  );
  deepStrictEqual(git.tags, ["v0.1.0", "v0.2.0"]);
  await npm.runCommand(["publish"], root);

  // A fix release: 0.2.0 => 0.2.1.
  git.commit("fix: repair the option");
  strictEqual(await release({ answer: "y" }), 0, "the patch release must succeed");
  assertIncludes(logged(), "release: 0.2.0 => 0.2.1");
  strictEqual((await readPkg(root)).version, "0.2.1");
  await npm.runCommand(["publish"], root);

  // A breaking release: 0.2.1 => 1.0.0, without a github link.
  pkg = await readPkg(root);
  pkg.homepage = "https://example.com/demo-lib";
  await writePkg(root, pkg);
  git.commit("feat!: replace the engine\n\nBREAKING CHANGE: the engine is replaced");
  strictEqual(await release({ answer: "y" }), 0, "the breaking release must succeed");
  assertIncludes(logged(), "release: 0.2.1 => 1.0.0");
  strictEqual(
    logged().includes("prefilled GitHub release link"),
    false,
    "a non-github homepage gets no link",
  );
  strictEqual((await readPkg(root)).version, "1.0.0");
  await npm.runCommand(["publish"], root);
  deepStrictEqual(
    npm.published.map((record) => record.version),
    ["0.1.0", "0.2.0", "0.2.1", "1.0.0"],
    "every release is recorded in order",
  );

  // A prerelease finalizes to 2.0.0; pre-publish stops before npm publish.
  npm.publishedVersions.set("demo-lib", "2.0.0-beta.1");
  git.commit("fix: finalise the prerelease");
  const publishCallsBefore = npm.calls.length;
  strictEqual(await release({ answer: "y" }), 0, "the prerelease release must succeed");
  assertIncludes(logged(), "release: 2.0.0-beta.1 => 2.0.0");
  assertIncludes(logged(), "release: run npm publish when ready");
  strictEqual(
    hasCall(npm.calls.slice(publishCallsBefore), ["publish"]),
    false,
    "no publish may run during pre-publish",
  );
  strictEqual(
    npm.publishedVersions.get("demo-lib"),
    "2.0.0-beta.1",
    "the store keeps the prerelease until the user publishes",
  );
  strictEqual((await readPkg(root)).version, "2.0.0");
}

test("lib-easy e2e: init, hooks, commit lint, precommit, check, build, changelog, doctor, upgrade, release", async () => {
  const openFixtures: Fixture[] = [];
  const fixture = await createFixture("lib-easy-e2e-");
  openFixtures.push(fixture);
  const git = new MockGit({ remotes: ["origin"] });
  const npm = new MockNpm();
  const ctx: StageContext = {
    fixture,
    root: fixture.root,
    temp: async () => {
      const temp = await createFixture("lib-easy-e2e-temp-");
      openFixtures.push(temp);
      return temp;
    },
    git,
    npm,
    router: new ProcessRouter(git, npm),
    logs: [],
    consumer: {},
    readme: `# demo-lib\n\n${"a demo library walked through the lib-easy end-to-end suite. ".repeat(30)}`,
  };
  useProcessExecutor(ctx.router);
  try {
    await stage("init", () => stageInit(ctx));
    await stage("hooks", () => stageHooks(ctx));
    await stage("seam", () => stageSeam(ctx));
    await stage("cli", () => stageCli());
    await stage("commitLint", () => stageCommitLint());
    await stage("precommit", () => stagePrecommit(ctx));
    await stage("check", () => stageCheck(ctx));
    await stage("build", () => stageBuild(ctx));

    // A releasable consumer package.json: everything the sanity checks demand.
    const pkg = await readPkg(ctx.root);
    pkg.license = "MIT";
    pkg.homepage = "https://github.com/tester/demo-lib";
    pkg.description = "a demo library for the lib-easy end-to-end suite";
    pkg.keywords = ["demo", "test", "library", "toolchain", "end-to-end", "lib-easy", "example"];
    pkg.author = "Tester <tester@example.com>";
    pkg.scripts = { ...pkg.scripts, "check-build": 'node --test "lib/**/*.test.ts"' };
    await writePkg(ctx.root, pkg);
    await fixture.write("README.md", ctx.readme);
    ctx.consumer = structuredClone(pkg);

    await stage("changelog", () => stageChangelog(ctx));
    await stage("doctor", () => stageDoctor(ctx));
    await stage("upgrade", () => stageUpgrade(ctx));
    await stage("releaseMatrix", () => stageReleaseMatrix(ctx));
  } finally {
    useProcessExecutor(null);
    for (const open of openFixtures) {
      await open.remove();
    }
  }
});
