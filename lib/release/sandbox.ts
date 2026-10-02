/**
 * The mock package sandbox: in-memory git and npm doubles for hermetic
 * e2e tests, processing every git/npm argv inside the test process through
 * the spawn seam. `MockGit` implements exactly the git surface lib-easy
 * emits (porcelain v2 branch headers, the `%H%x1f%B%x1e` log format, tag
 * ranges, config, staged diffs) and is scriptable for dirty trees,
 * ahead/behind counts, missing upstreams, detached heads, failed fetches,
 * failed tags and logs, failed pushes and tag collisions. `MockNpm` is a fake
 * registry: `npm show` answers from a local version store, `npm publish`
 * records the tarball and bumps the store, and audit/check-build are
 * scriptable, as are the `npm whoami` / `npm owner ls` answers behind the
 * release ownership check. `ProcessRouter` is the spawn-seam executor wiring
 * both into
 * `useProcessExecutor`, passing everything else (tsc, biome, node) through to
 * the real child_process. Unknown git/npm argv forms throw, so the mocks can
 * never silently drift from what lib actually emits.
 */

import { join } from "node:path";
import { buildProject } from "../build/build.ts";
import { linkSelfInto } from "../init/init.ts";
import { readJson } from "../util/json.ts";
import {
  type CapturedResult,
  type ProcessExecutor,
  realCapture,
  realRunAttached,
  realRunShellAttached,
  type SpawnOptions,
} from "../util/spawn.ts";

function ok(stdout: string): CapturedResult {
  return { status: 0, stdout, stderr: "" };
}

function fail(status: number, stderr: string): CapturedResult {
  return { status, stdout: "", stderr };
}

function unsupportedGit(argv: readonly string[]): never {
  throw new Error(`mock git: unsupported argv: git ${argv.join(" ")}`);
}

function unsupportedNpm(argv: readonly string[]): never {
  throw new Error(`mock npm: unsupported argv: npm ${argv.join(" ")}`);
}

export interface MockGitScript {
  /** The checked-out branch; main is what the release flow expects. */
  branch?: string;
  /** Configured remotes; an empty list skips the push steps, like real git. */
  remotes?: string[];
  /** The tracked upstream; defaults to `<first remote>/<branch>` when remotes exist. */
  upstream?: string | null;
  ahead?: number;
  behind?: number;
  dirty?: boolean;
  detachedHead?: boolean;
  /** `core.hooksPath`, as `git config` would answer it. */
  hooksPath?: string | null;
  /** Files staged in the index, as `git diff --name-only --cached` lists them. */
  stagedFiles?: string[];
  /** Makes every command fail like git outside a repository. */
  notARepo?: boolean;
  fetchFails?: boolean;
  /** Makes `git log` answer non-zero, for the release flow's log failure path. */
  logFails?: boolean;
  /** Makes `git tag` answer non-zero, for the release flow's tag failure path. */
  tagFails?: boolean;
  /** Makes `git add` answer non-zero, for the release flow's commit step. */
  addFails?: boolean;
  /** How many pushes fail before one succeeds. */
  pushesToFail?: number;
  /** Seed commit messages, oldest first. */
  commits?: string[];
  /** Seed tag names, attached to the current head in order. */
  tags?: string[];
}

export interface MockCommit {
  hash: string;
  message: string;
}

const GLOBAL_FLAGS = new Set(["--no-optional-locks", "--no-pager"]);

/** An in-memory git repository processing the argv lib-easy emits. */
export class MockGit {
  /** The checked-out branch; mutable so scripted scenarios can move off main. */
  branch: string;
  readonly remotes: string[];
  upstream: string | null;
  ahead: number;
  behind: number;
  dirty: boolean;
  readonly detachedHead: boolean;
  /** `core.hooksPath` for `git config`, or null when unset. */
  hooksPath: string | null;
  /** The staged index, answered by `git diff --name-only --cached`. */
  stagedFiles: string[];
  notARepo: boolean;
  fetchFails: boolean;
  logFails: boolean;
  tagFails: boolean;
  addFails: boolean;
  pushesToFail: number;
  /** All commits, oldest first. */
  readonly commits: MockCommit[] = [];
  /** All tag names, in creation order. */
  readonly tags: string[] = [];
  /** Tags pushed to a remote, in push order. */
  readonly pushedTags: string[] = [];
  /** Every git invocation, for asserting the exact git traffic. */
  readonly calls: string[][] = [];
  /** Every shell pipeline git invocation (`git add <paths>`). */
  readonly shellCalls: string[][] = [];
  private readonly tagHeads = new Map<string, string>();
  private counter = 0;

  constructor(script: MockGitScript = {}) {
    this.branch = script.branch ?? "main";
    this.remotes = [...(script.remotes ?? [])];
    this.upstream =
      script.upstream === undefined
        ? this.remotes.length > 0
          ? `${this.remotes[0]}/${this.branch}`
          : null
        : script.upstream;
    this.ahead = script.ahead ?? 0;
    this.behind = script.behind ?? 0;
    this.dirty = script.dirty ?? false;
    this.detachedHead = script.detachedHead ?? false;
    this.hooksPath = script.hooksPath ?? null;
    this.stagedFiles = [...(script.stagedFiles ?? [])];
    this.notARepo = script.notARepo ?? false;
    this.fetchFails = script.fetchFails ?? false;
    this.logFails = script.logFails ?? false;
    this.tagFails = script.tagFails ?? false;
    this.addFails = script.addFails ?? false;
    this.pushesToFail = script.pushesToFail ?? 0;
    for (const message of script.commits ?? []) {
      this.commit(message);
    }
    for (const tag of script.tags ?? []) {
      this.createTag(tag);
    }
  }

  /** Appends a commit with the next deterministic hash. */
  commit(message: string): string {
    this.counter += 1;
    const hash = this.counter.toString(16).padStart(40, "0");
    this.commits.push({ hash, message });
    return hash;
  }

  /** Creates a tag at the current head; records a collision like `git tag`. */
  createTag(name: string): void {
    if (this.tags.includes(name)) {
      throw new Error(`fatal: tag '${name}' already exists`);
    }
    this.tags.push(name);
    const head = this.commits.at(-1);
    if (head !== undefined) {
      this.tagHeads.set(name, head.hash);
    }
  }

  /** Records `git add <paths>` from a shell pipeline into the staged index. */
  shellAdd(paths: readonly string[]): void {
    for (const path of paths) {
      if (!this.stagedFiles.includes(path)) {
        this.stagedFiles.push(path);
      }
    }
    this.dirty = false;
  }

  private record(args: readonly string[]): void {
    this.calls.push([...args]);
  }

  capture(args: readonly string[], _cwd: string): CapturedResult {
    this.record(args);
    return this.respond(args);
  }

  run(args: readonly string[], _cwd: string): Promise<number | null> {
    this.record(args);
    return Promise.resolve(this.respond(args).status);
  }

  private readonly handlers: Record<
    string,
    (operands: string[], rest: readonly string[]) => CapturedResult
  > = {
    status: () => this.statusResult(),
    remote: () => ok(this.remotes.join("\n")),
    config: (operands) => this.configResult(operands),
    diff: (operands) => this.diffResult(operands),
    tag: (operands) => this.tagResult(operands),
    log: (_operands, rest) => this.logResult(rest),
    fetch: () => (this.fetchFails ? fail(1, "mock git: fetch failed") : ok("")),
    add: (operands) => this.addResult(operands),
    commit: (operands) => this.commitResult(operands),
    push: (operands) => this.pushResult(operands),
    "rev-parse": (operands) => this.revParseResult(operands),
  };

  private respond(args: readonly string[]): CapturedResult {
    const rest = args.filter((arg) => !GLOBAL_FLAGS.has(arg));
    if (rest[0] === "init") {
      return this.initResult(rest.slice(1));
    }
    if (this.notARepo) {
      return fail(128, "fatal: not a git repository (or any of the parent directories): .git");
    }
    const [command = "", ...operands] = rest;
    const handler = this.handlers[command];
    if (handler === undefined) {
      unsupportedGit(args);
    }
    return handler(operands, rest);
  }

  private initResult(operands: readonly string[]): CapturedResult {
    if (operands.length !== 2 || operands[0] !== "-b" || operands[1] === undefined) {
      unsupportedGit(["init", ...operands]);
    }
    const reinit = !this.notARepo;
    this.notARepo = false;
    return ok(
      reinit ? "Reinitialized existing Git repository" : "Initialized empty Git repository",
    );
  }

  private revParseResult(operands: readonly string[]): CapturedResult {
    if (operands.length !== 1 || operands[0] !== "--git-dir") {
      unsupportedGit(["rev-parse", ...operands]);
    }
    return ok(".git\n");
  }

  private statusResult(): CapturedResult {
    const head = this.commits.at(-1);
    const lines = [
      `# branch.oid ${head === undefined ? "(initial)" : head.hash}`,
      `# branch.head ${this.detachedHead ? "(detached)" : this.branch}`,
    ];
    if (this.upstream !== null) {
      lines.push(`# branch.upstream ${this.upstream}`);
    }
    lines.push(`# branch.ab +${this.ahead} -${this.behind}`);
    if (this.dirty) {
      lines.push("? uncommitted.txt");
    }
    return ok(lines.join("\n"));
  }

  private configResult(operands: string[]): CapturedResult {
    if (operands[0] === "--unset" && operands[1] === "core.hooksPath") {
      this.hooksPath = null;
      return ok("");
    }
    if (operands[0] !== "core.hooksPath") {
      unsupportedGit(["config", ...operands]);
    }
    if (operands.length === 1) {
      return this.hooksPath === null ? fail(1, "") : ok(`${this.hooksPath}\n`);
    }
    if (operands.length === 2) {
      this.hooksPath = operands[1] ?? "";
      return ok("");
    }
    unsupportedGit(["config", ...operands]);
  }

  private diffResult(operands: string[]): CapturedResult {
    const expected = ["--diff-filter=ACM", "--name-only", "--cached"];
    if (operands.length !== expected.length || operands.some((arg, i) => arg !== expected[i])) {
      unsupportedGit(["diff", ...operands]);
    }
    return ok(this.stagedFiles.join("\n"));
  }

  private tagResult(operands: string[]): CapturedResult {
    if (operands[0] === "--list") {
      if (this.tagFails) {
        return fail(1, "mock git: tag failed");
      }
      const pattern = operands[1] ?? "*";
      const prefix = pattern.endsWith("*") === true ? pattern.slice(0, -1) : null;
      const listed = this.tags.filter((tag) =>
        prefix === null ? tag === pattern : tag.startsWith(prefix),
      );
      return ok(listed.join("\n"));
    }
    if (operands[0] === "-a") {
      const name = operands[1] ?? "";
      try {
        this.createTag(name);
        return ok("");
      } catch (error) {
        return fail(128, error instanceof Error ? error.message : "tag failed");
      }
    }
    unsupportedGit(["tag", ...operands]);
  }

  private logResult(rest: readonly string[]): CapturedResult {
    const format = rest.find((arg) => arg.startsWith("--pretty=format:"));
    if (format === undefined) {
      unsupportedGit(rest);
    }
    if (this.logFails) {
      return fail(1, "mock git: log failed");
    }
    const ranges = rest.slice(1).filter((arg) => !arg.startsWith("--"));
    const range = ranges[0] ?? "HEAD";
    let selected = this.commits;
    if (range.includes("..")) {
      const [from] = range.split("..");
      const tagHash = from === undefined ? undefined : this.tagHeads.get(from);
      const index =
        tagHash === undefined ? -1 : this.commits.findIndex((commit) => commit.hash === tagHash);
      selected = this.commits.slice(index + 1);
    }
    const template = format.slice("--pretty=format:".length);
    const records = [...selected]
      .reverse()
      .map((commit) =>
        template
          .replaceAll("%H", commit.hash)
          .replaceAll("%B", `${commit.message}\n`)
          .replaceAll("%x1f", "\x1f")
          .replaceAll("%x1e", "\x1e"),
      );
    return ok(records.join("\n"));
  }

  private addResult(operands: string[]): CapturedResult {
    if (operands.length !== 1 || operands[0] !== "-A") {
      unsupportedGit(["add", ...operands]);
    }
    if (this.addFails) {
      return fail(1, "mock git: add failed");
    }
    this.dirty = false;
    return ok("");
  }

  private commitResult(operands: string[]): CapturedResult {
    if (operands[0] !== "-m") {
      unsupportedGit(["commit", ...operands]);
    }
    this.commit(operands[1] ?? "");
    if (this.upstream !== null) {
      this.ahead += 1;
    }
    return ok("");
  }

  private pushResult(operands: string[]): CapturedResult {
    if (this.pushesToFail > 0) {
      this.pushesToFail -= 1;
      return fail(1, "mock git: push rejected");
    }
    if (operands.length === 0) {
      this.ahead = 0;
      this.behind = 0;
    } else if (operands.length >= 2) {
      this.pushedTags.push(operands[1] ?? "");
    }
    return ok("");
  }
}

export interface MockNpmScript {
  /** Registry state at the start: package name to latest published version. */
  publishedVersions?: Record<string, string>;
  /** Makes the audit step report problems. */
  auditVulnerable?: boolean;
}

export interface MockPublish {
  name: string;
  version: string;
}

/** How `npm run check-build` answers: clean, failing, or the real test child. */
export type MockCheckBuild = "ok" | "fail" | "real";

/** A fake npm registry processing the argv lib-easy emits. */
export class MockNpm {
  /** Every npm invocation, for asserting the exact npm traffic. */
  readonly calls: string[][] = [];
  /** The registry's latest version per package name. */
  readonly publishedVersions = new Map<string, string>();
  /** Every successful publish, in order. */
  readonly published: MockPublish[] = [];
  auditVulnerable: boolean = false;
  checkBuild: MockCheckBuild = "ok";
  /** The `npm whoami` answer; null simulates no login. */
  whoami: string | null = "tester";
  /** Registry owners per package name; unlisted packages are owned by whoami. */
  readonly owners = new Map<string, string[]>();
  /** Makes `npm owner ls` answer non-zero, for the ownership error path. */
  ownerLsFails: boolean = false;
  /** Executes the project's real test suite when checkBuild is "real". */
  realCheckBuild?: (cwd: string) => Promise<number | null>;

  constructor(script: MockNpmScript = {}) {
    for (const [name, version] of Object.entries(script.publishedVersions ?? {})) {
      this.publishedVersions.set(name, version);
    }
    this.auditVulnerable = script.auditVulnerable ?? false;
  }

  private record(args: readonly string[]): void {
    this.calls.push([...args]);
  }

  /** Processes a captured npm invocation (`npm show <name> version`). */
  captureCommand(args: readonly string[]): CapturedResult {
    this.record(args);
    if (args.length === 1 && args[0] === "whoami") {
      return this.whoami === null
        ? fail(1, "npm error code ENEEDAUTH\nnpm error need auth")
        : ok(`${this.whoami}\n`);
    }
    if (args.length === 3 && args[0] === "owner" && args[1] === "ls") {
      if (this.ownerLsFails) {
        return fail(1, "npm error code E500");
      }
      const listed = this.owners.get(args[2] ?? "") ?? [this.whoami ?? "tester"];
      return ok(listed.map((owner) => `${owner} <${owner}@example.com>\n`).join(""));
    }
    if (args.length !== 3 || args[0] !== "show" || args[2] !== "version") {
      unsupportedNpm(args);
    }
    const published = this.publishedVersions.get(args[1] ?? "");
    return published === undefined
      ? fail(1, "npm error code E404\nnpm error 404 Not Found")
      : ok(`${published}\n`);
  }

  private readonly runHandlers: Record<
    string,
    (args: readonly string[], cwd: string) => Promise<number | null>
  > = {
    audit: async () => (this.auditVulnerable ? 1 : 0),
    install: async (args, cwd) => {
      if (args.length > 2 || (args.length === 2 && args[1] !== "--engine-strict")) {
        unsupportedNpm(args);
      }
      await linkSelfInto(cwd);
      return 0;
    },
    "run build": async (args, cwd) => {
      if (args.length !== 2) {
        unsupportedNpm(args);
      }
      try {
        await buildProject(cwd);
        return 0;
      } catch {
        return 1;
      }
    },
    "run check-build": async (args, cwd) => {
      if (args.length !== 2) {
        unsupportedNpm(args);
      }
      if (this.checkBuild === "fail") {
        return 1;
      }
      if (this.checkBuild === "real") {
        if (this.realCheckBuild === undefined) {
          return 0;
        }
        return await this.realCheckBuild(cwd);
      }
      return 0;
    },
    publish: async (args, cwd) => {
      if (args.length !== 1) {
        unsupportedNpm(args);
      }
      const pkg = await readJson<{ name?: string; version?: string }>(join(cwd, "package.json"));
      const record = { name: pkg.name ?? "", version: pkg.version ?? "" };
      this.publishedVersions.set(record.name, record.version);
      this.published.push(record);
      return 0;
    },
  };

  /** Processes an attached npm invocation (audit, install, run, publish). */
  runCommand(args: readonly string[], cwd: string): Promise<number | null> {
    this.record(args);
    const [command = "", sub = ""] = args;
    const handler = this.runHandlers[command === "run" ? `run ${sub}` : command];
    if (handler === undefined) {
      unsupportedNpm(args);
    }
    return handler(args, cwd);
  }
}

const WHITESPACE = /\s/;

/**
 * Splits a shell command string into words: single quotes (with the `'\''`
 * escape), double quotes and backslash escapes, as lib's shell-escaped
 * precommit pipelines need.
 */
export function splitShellWords(command: string): string[] {
  const words: string[] = [];
  let current = "";
  let hasWord = false;
  let index = 0;
  const flush = (): void => {
    if (hasWord) {
      words.push(current);
      current = "";
      hasWord = false;
    }
  };
  while (index < command.length) {
    const char = command[index] ?? "";
    if (char === "'") {
      index += 1;
      for (;;) {
        const inner = command[index] ?? "";
        if (inner === "") {
          throw new Error(`mock shell: unterminated single quote: ${command}`);
        }
        if (inner === "'") {
          index += 1;
          break;
        }
        current += inner;
        index += 1;
      }
      hasWord = true;
      continue;
    }
    if (char === '"') {
      index += 1;
      for (;;) {
        const inner = command[index] ?? "";
        if (inner === "") {
          throw new Error(`mock shell: unterminated double quote: ${command}`);
        }
        if (inner === '"') {
          index += 1;
          break;
        }
        current += inner;
        index += 1;
      }
      hasWord = true;
      continue;
    }
    if (char === "\\") {
      current += command[index + 1] ?? "";
      index += 2;
      hasWord = true;
      continue;
    }
    if (WHITESPACE.test(char)) {
      flush();
      index += 1;
      continue;
    }
    current += char;
    index += 1;
    hasWord = true;
  }
  flush();
  return words;
}

/**
 * The spawn-seam executor for hermetic tests: git and npm argv are processed
 * in-process by the mocks, everything else reaches the real child_process.
 */
export class ProcessRouter implements ProcessExecutor {
  readonly git: MockGit;
  readonly npm: MockNpm;

  constructor(git: MockGit, npm: MockNpm) {
    this.git = git;
    this.npm = npm;
  }

  captureSync(command: string, args: readonly string[], options?: SpawnOptions): CapturedResult {
    if (command === "git") {
      return this.git.capture(args, options?.cwd ?? process.cwd());
    }
    if (command === "npm") {
      return this.npm.captureCommand(args);
    }
    return realCapture(command, args, options);
  }

  run(command: string, args: readonly string[], options?: SpawnOptions): Promise<number | null> {
    if (command === "git") {
      return this.git.run(args, options?.cwd ?? process.cwd());
    }
    if (command === "npm") {
      return this.npm.runCommand(args, options?.cwd ?? process.cwd());
    }
    return realRunAttached(command, args, options);
  }

  runShell(command: string, options?: SpawnOptions): Promise<number | null> {
    const words = splitShellWords(command);
    if (words[0] === "git") {
      const [sub = "", ...paths] = words.slice(1);
      if (sub !== "add" || paths.length === 0) {
        throw new Error(`mock git: unsupported shell pipeline: ${command}`);
      }
      this.git.shellCalls.push([...paths]);
      this.git.shellAdd(paths);
      return Promise.resolve(0);
    }
    if (words[0] === "npm") {
      throw new Error(`mock npm: shell pipelines must not invoke npm: ${command}`);
    }
    return realRunShellAttached(command, options);
  }
}
