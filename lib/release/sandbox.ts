/**
 * The mock package sandbox: in-memory git and npm doubles for hermetic
 * release-flow tests. `MockGit` implements just the git surface lib-easy
 * talks to (`status --porcelain=2 --branch`, `remote`, `tag`, `log`,
 * `describe`, `fetch`, `add`, `commit`, `push`) and is scriptable to force
 * scenarios that are awkward to stage against a real repository: dirty trees,
 * ahead/behind counts, missing upstreams, detached heads, failed pushes and
 * tag collisions. `MockNpm` is a fake registry behind the `ReleaseDeps` seam,
 * backed by a local version store: `npm show` answers from the store, publish
 * records the tarball and bumps it, and audit is scriptable clean or
 * vulnerable.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type GitRunner } from "../git/runner.ts";
import { type CapturedResult } from "../util/spawn.ts";
import { type PublishedVersion } from "./release.ts";
import { parseVersion } from "./version.ts";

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
  /** Makes every command fail like git outside a repository. */
  notARepo?: boolean;
  fetchFails?: boolean;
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

function ok(stdout: string): CapturedResult {
  return { status: 0, stdout, stderr: "" };
}

function fail(status: number, stderr: string): CapturedResult {
  return { status, stdout: "", stderr };
}

/** An in-memory git repository implementing the GitRunner seam. */
export class MockGit implements GitRunner {
  readonly branch: string;
  readonly remotes: string[];
  upstream: string | null;
  ahead: number;
  behind: number;
  dirty: boolean;
  readonly detachedHead: boolean;
  notARepo: boolean;
  fetchFails: boolean;
  pushesToFail: number;
  /** All commits, oldest first. */
  readonly commits: MockCommit[] = [];
  /** All tag names, in creation order. */
  readonly tags: string[] = [];
  /** Tags pushed to a remote, in push order. */
  readonly pushedTags: string[] = [];
  /** Every git invocation, for asserting the exact git traffic. */
  readonly calls: string[][] = [];
  private readonly tagHeads = new Map<string, string>();
  private counter = 0;

  constructor(script: MockGitScript = {}) {
    this.branch = script.branch ?? "main";
    this.remotes = [...(script.remotes ?? [])];
    this.upstream =
      script.upstream !== undefined
        ? script.upstream
        : this.remotes.length > 0
          ? `${this.remotes[0]}/${this.branch}`
          : null;
    this.ahead = script.ahead ?? 0;
    this.behind = script.behind ?? 0;
    this.dirty = script.dirty ?? false;
    this.detachedHead = script.detachedHead ?? false;
    this.notARepo = script.notARepo ?? false;
    this.fetchFails = script.fetchFails ?? false;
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

  /** Creates a tag at the current head; throws on collision, like `git tag`. */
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

  capture(args: readonly string[], _cwd: string): CapturedResult {
    this.calls.push([...args]);
    return this.respond(args);
  }

  run(args: readonly string[], _cwd: string): Promise<number | null> {
    this.calls.push([...args]);
    return Promise.resolve(this.respond(args).status);
  }

  private respond(args: readonly string[]): CapturedResult {
    if (this.notARepo) {
      return fail(128, "fatal: not a git repository (or any of the parent directories): .git");
    }
    const rest = args.filter((arg) => !GLOBAL_FLAGS.has(arg));
    const [command = "", ...operands] = rest;
    switch (command) {
      case "status":
        return this.statusResult();
      case "remote":
        return ok(this.remotes.join("\n"));
      case "tag":
        return this.tagResult(operands);
      case "log":
        return this.logResult(rest);
      case "describe":
        return this.describeResult();
      case "fetch":
        return this.fetchFails ? fail(1, "mock git: fetch failed") : ok("");
      case "add":
        this.dirty = false;
        return ok("");
      case "commit":
        return this.commitResult(operands);
      case "push":
        return this.pushResult(operands);
      default:
        return fail(1, `mock git: unsupported command: ${command}`);
    }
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

  private tagResult(operands: string[]): CapturedResult {
    if (operands[0] === "--list") {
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
    return fail(1, "mock git: unsupported tag operands");
  }

  private logResult(rest: readonly string[]): CapturedResult {
    const format = rest.find((arg) => arg.startsWith("--pretty=format:"));
    if (format === undefined) {
      return fail(1, "mock git: log needs --pretty=format");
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
          .replaceAll("%x1e", "\x1e")
          .replaceAll("%x01", "\x01"),
      );
    return ok(records.join("\n"));
  }

  private describeResult(): CapturedResult {
    const latest = this.tags.at(-1);
    return latest === undefined
      ? fail(128, "fatal: No names found, cannot describe anything.")
      : ok(latest);
  }

  private commitResult(operands: string[]): CapturedResult {
    if (operands[0] !== "-m") {
      return fail(1, "mock git: commit needs -m");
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
  /** Makes `npm publish` fail without recording anything. */
  failPublish?: boolean;
  /** Makes the audit step report problems. */
  auditVulnerable?: boolean;
}

export interface MockPublish {
  name: string;
  version: string;
}

/**
 * The complete dependency surface `MockNpm.deps` returns; assignable to
 * `Partial<ReleaseDeps>` and directly callable in tests.
 */
export interface MockNpmDeps {
  resolvePublishedVersion: (name: string, root: string) => Promise<PublishedVersion>;
  audit: (root: string) => Promise<void>;
  npm: (args: readonly string[]) => Promise<number | null>;
}

/** A fake npm registry behind the `ReleaseDeps` seam. */
export class MockNpm {
  /** Every npm subcommand the flow ran, for asserting order. */
  readonly calls: string[][] = [];
  /** The registry's latest version per package name. */
  readonly publishedVersions = new Map<string, string>();
  /** Every successful publish, in order. */
  readonly published: MockPublish[] = [];
  auditVulnerable = false;
  failPublish = false;
  failCheckBuild = false;

  constructor(script: MockNpmScript = {}) {
    for (const [name, version] of Object.entries(script.publishedVersions ?? {})) {
      this.publishedVersions.set(name, version);
    }
    this.auditVulnerable = script.auditVulnerable ?? false;
    this.failPublish = script.failPublish ?? false;
  }

  /** Registry lookups from the store, a scriptable audit, and recorded subcommands. */
  deps(root: string): MockNpmDeps {
    return {
      resolvePublishedVersion: async (name) => {
        const published = this.publishedVersions.get(name);
        if (published === undefined) {
          return { version: null };
        }
        const version = parseVersion(published);
        return version === null ? { version: null } : { version };
      },
      audit: async () => {
        if (this.auditVulnerable) {
          throw new Error("npm audit reported problems");
        }
      },
      npm: async (args) => {
        this.calls.push([...args]);
        if (args[0] === "install") {
          return 0;
        }
        if (args[0] === "run") {
          return args[1] === "check-build" && this.failCheckBuild ? 1 : 0;
        }
        if (args[0] === "publish") {
          if (this.failPublish) {
            return 1;
          }
          const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
            name?: string;
            version?: string;
          };
          const record = { name: pkg.name ?? "", version: pkg.version ?? "" };
          this.publishedVersions.set(record.name, record.version);
          this.published.push(record);
          return 0;
        }
        return 1;
      },
    };
  }
}
