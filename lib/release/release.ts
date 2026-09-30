/**
 * The release flow, absorbing pub-time: preconditions (main, clean, level
 * with remote), package.json sanity checks, `npm audit`, semantic-release
 * style version inference from the npm registry and conventional commits, an
 * interactive confirmation, then version bump, changelog, clean reinstall,
 * build, check-build, tag, push and `npm publish`. `--dry-run` plans the
 * release without touching anything.
 */

import { lookup } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  collectCommitsSinceTag,
  composeChangelog,
  renderChangelog,
} from "../changelog/changelog.ts";
import { type GitRunner, realGit } from "../git/runner.ts";
import { ask } from "../util/ask.ts";
import { capture, runAttached } from "../util/spawn.ts";
import {
  buildRelease,
  getCommitsSinceLastTag,
  type ReleaseData,
  renderReleaseMarkdown,
} from "./conventional.ts";
import { type PackageJsonLike, sanityCheckPackageJson } from "./sanity.ts";
import { NEW_VERSION, parseVersion, type Version, versionToString } from "./version.ts";

export interface PublishedVersion {
  /** The latest version on the registry, or null when never published. */
  version: Version | null;
  warning?: string;
}

export interface ReleaseDeps {
  resolvePublishedVersion: (name: string, root: string) => Promise<PublishedVersion>;
  audit: (root: string) => Promise<void>;
  /**
   * Runs an npm subcommand (install, run, publish) from the project root.
   * Injectable so tests can simulate the whole deploy without side effects.
   */
  npm: (args: readonly string[]) => Promise<number | null>;
  /** Asks the user for confirmation; resolvable with anything. */
  ask: (prompt: string) => Promise<string>;
  /**
   * The git surface the release flow talks to. Injectable so tests can run
   * the flow against an in-memory repository.
   */
  git: GitRunner;
}

export interface ReleaseOptions {
  dryRun: boolean;
  /** Prepare everything (version, changelog, build, tag) but skip `npm publish`. */
  noPublish: boolean;
  log: (message: string) => void;
  deps?: Partial<ReleaseDeps>;
}

const FINAL_CHECKLIST = [
  "do you need to update the readme?",
  "would anything be better as a peer dependency?",
  "are the examples in the readme examples for cli/api also tests?",
];

async function isOnline(): Promise<boolean> {
  try {
    await lookup("registry.npmjs.org");
    return true;
  } catch {
    return false;
  }
}

/** Latest published version on the npm registry; null when never published. */
export async function resolvePublishedVersion(
  name: string,
  root: string,
): Promise<PublishedVersion> {
  const result = capture("npm", ["show", name, "version"], { cwd: root });
  if (result.status === 0) {
    const version = parseVersion(result.stdout.trim());
    if (version !== null) {
      return { version };
    }
  }
  if (await isOnline()) {
    return { version: null };
  }
  return {
    version: null,
    warning: "could not reach the npm registry; treating the package as never published",
  };
}

/** Fails unless `npm audit` exits cleanly. */
export async function npmAudit(root: string): Promise<void> {
  const code = await runAttached("npm", ["audit"], { cwd: root });
  if (code !== 0) {
    throw new Error("npm audit reported problems");
  }
}

interface GitStatus {
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  clean: boolean;
  remotes: string[];
}

function readGitStatus(root: string, git: GitRunner): GitStatus {
  const status = git.capture(["--no-optional-locks", "status", "--porcelain=2", "--branch"], root);
  if (status.status !== 0) {
    throw new Error("not a git repository (or git failed)");
  }
  let branch = "";
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let clean = true;
  for (const line of status.stdout.split("\n")) {
    if (line.startsWith("# branch.head ")) {
      branch = line.slice("# branch.head ".length).trim();
    } else if (line.startsWith("# branch.upstream ")) {
      upstream = line.slice("# branch.upstream ".length).trim();
    } else if (line.startsWith("# branch.ab ")) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line.trim());
      if (match !== null) {
        ahead = Number.parseInt(match[1] ?? "0", 10);
        behind = Number.parseInt(match[2] ?? "0", 10);
      }
    } else if (!line.startsWith("# ") && line.trim() !== "") {
      // Header lines all start with "# "; anything else is a worktree change.
      clean = false;
    }
  }
  const remotes = git
    .capture(["remote"], root)
    .stdout.split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return { branch, upstream, ahead, behind, clean, remotes };
}

function authorString(author: PackageJsonLike["author"]): string {
  if (typeof author === "string") {
    return author;
  }
  if (author === undefined) {
    return "";
  }
  return [
    author.name ?? "",
    author.email === undefined ? "" : `<${author.email}>`,
    author.url === undefined ? "" : `(${author.url})`,
  ]
    .filter((part) => part !== "")
    .join(" ");
}

/** The license banner comment pub-time injects into built entrypoints. */
export function bannerComment(pkg: PackageJsonLike): string {
  const parts = [
    pkg.name ?? "",
    authorString(pkg.author),
    pkg.license === undefined ? "" : `@license ${pkg.license}`,
  ];
  return `/**! ${parts.filter((part) => part !== "").join(" | ")} */`;
}

/** Prepends the license banner to the built entrypoints and bins. */
export async function injectBanners(root: string, pkg: PackageJsonLike): Promise<string[]> {
  const banner = bannerComment(pkg);
  const targets = new Set<string>();
  const mainExport = (pkg.exports as Record<string, unknown> | undefined)?.["."];
  if (typeof mainExport === "string") {
    targets.add(mainExport);
  }
  for (const binPath of Object.values(pkg.bin ?? {})) {
    if (typeof binPath === "string") {
      targets.add(binPath);
    }
  }
  const injected: string[] = [];
  for (const relative of targets) {
    const path = join(root, relative.replace(/^\.\//, ""));
    if (!existsSync(path)) {
      continue;
    }
    const contents = readFileSync(path, "utf8");
    if (contents.includes(banner)) {
      continue;
    }
    const firstNewline = contents.indexOf("\n");
    const firstLine = firstNewline === -1 ? contents : contents.slice(0, firstNewline);
    const rest = firstNewline === -1 ? "" : contents.slice(firstNewline + 1);
    const updated = firstLine.startsWith("#!")
      ? `${firstLine}\n${banner}\n${rest}`
      : `${banner}\n${contents}`;
    await writeFile(path, updated);
    injected.push(relative);
  }
  return injected;
}

async function writePackageJsonVersion(root: string, next: string): Promise<void> {
  const path = join(root, "package.json");
  const pkg = JSON.parse(await readFile(path, "utf8")) as PackageJsonLike & Record<string, unknown>;
  pkg.version = next;
  await writeFile(path, `${JSON.stringify(pkg, null, 2)}\n`);
}

async function writeChangelogSection(root: string, heading: string, git: GitRunner): Promise<void> {
  const input = await collectCommitsSinceTag(root, git);
  const changelogPath = join(root, "CHANGELOG.md");
  const existing = existsSync(changelogPath) ? await readFile(changelogPath, "utf8") : null;
  await writeFile(changelogPath, composeChangelog(existing, renderChangelog(input), heading));
}

/** Plans and (unless dry-run) executes the release; returns a process exit code. */
export async function runRelease(root: string, options: ReleaseOptions): Promise<number> {
  const log = options.log;
  const deps: ReleaseDeps = {
    resolvePublishedVersion,
    audit: npmAudit,
    npm: (args) => runAttached("npm", args, { cwd: root }),
    ask,
    git: realGit,
    ...options.deps,
  };

  if (options.dryRun) {
    log("dry-run: the package will not be published and nothing will be written");
  }

  // Preconditions.
  if (!existsSync(join(root, "package.json"))) {
    log("release: must be run from a package root (package.json not found)");
    return 1;
  }
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as PackageJsonLike;
  let status: GitStatus;
  try {
    status = readGitStatus(root, deps.git);
  } catch (error) {
    log(`release: ${error instanceof Error ? error.message : "git failed"}`);
    return 1;
  }
  if (status.branch !== "main") {
    log(`release: can only release from main (currently on "${status.branch}")`);
    return 1;
  }
  if (!status.clean) {
    log("release: local has uncommitted files");
    return 1;
  }
  if (status.remotes.length > 0) {
    if (status.upstream === null) {
      log("release: main must track origin/main");
      return 1;
    }
    if (status.ahead !== 0 || status.behind !== 0) {
      log("release: local is not level with remote; push or pull first");
      return 1;
    }
    if (!options.dryRun) {
      log("release: fetching remotes");
      const fetch = await deps.git.run(["fetch", "--all", "--prune"], root);
      if (fetch !== 0) {
        log("release: git fetch failed");
        return 1;
      }
    }
  } else {
    log("release: no git remote configured; push steps will be skipped");
  }

  // package.json sanity checks.
  const readme = existsSync(join(root, "README.md"))
    ? await readFile(join(root, "README.md"), "utf8")
    : null;
  const { errors } = sanityCheckPackageJson(pkg, readme);
  if (errors.length > 0) {
    for (const error of errors) {
      log(`release: ${error}`);
    }
    return 1;
  }

  // npm audit.
  if (options.dryRun) {
    log("dry-run: skip npm audit");
  } else {
    log("release: running npm audit");
    try {
      await deps.audit(root);
    } catch (error) {
      log(`release: ${error instanceof Error ? error.message : "npm audit failed"}`);
      return 1;
    }
  }

  // Version inference.
  const published = await deps.resolvePublishedVersion(pkg.name ?? "", root);
  if (published.warning !== undefined) {
    log(`release: ${published.warning}`);
  }
  const prev = published.version ?? NEW_VERSION;
  let commits: Awaited<ReturnType<typeof getCommitsSinceLastTag>>;
  try {
    commits = await getCommitsSinceLastTag(root, deps.git);
  } catch (error) {
    log(`release: ${error instanceof Error ? error.message : "git log failed"}`);
    return 1;
  }
  if (commits.length === 0) {
    log("release: no new commits since the last release");
    return 1;
  }
  const data: ReleaseData = buildRelease(prev, commits);
  const next = versionToString(data.next);

  // Plan display and confirmation.
  log(`release: ${versionToString(prev)} => ${next}`);
  const markdown = renderReleaseMarkdown(data);
  if (markdown !== "") {
    log(markdown.trimEnd());
  }
  log("release: final checklist:");
  for (const item of FINAL_CHECKLIST) {
    log(`release:   - ${item}`);
  }
  if (!options.dryRun) {
    const answer = (await deps.ask(`release ${next}? [N/y]`)).trim().toLowerCase();
    if (answer !== "y") {
      log("release: aborted");
      return 1;
    }
  }

  // Mutations; each step is skipped with a note under --dry-run.
  const step = async (
    description: string,
    action: () => Promise<number | null | void>,
  ): Promise<number> => {
    if (options.dryRun) {
      log(`dry-run: would ${description}`);
      return 0;
    }
    const code = await action();
    if (typeof code === "number" && code !== 0) {
      log(`release: failed while running: ${description}`);
      return 1;
    }
    return 0;
  };

  if (
    (await step("update the version in package.json", async () => {
      await writePackageJsonVersion(root, next);
    })) !== 0
  ) {
    return 1;
  }
  if (
    (await step("add the release section to CHANGELOG.md", async () => {
      await writeChangelogSection(root, `## v${next}`, deps.git);
    })) !== 0
  ) {
    return 1;
  }
  if (
    (await step("reinstall dependencies from scratch", async () => {
      await rm(join(root, "node_modules"), { recursive: true, force: true });
      return deps.npm(["install", "--engine-strict"]);
    })) !== 0
  ) {
    return 1;
  }
  if ((await step("run the build", () => deps.npm(["run", "build"]))) !== 0) {
    return 1;
  }
  if ((await step("run check-build", () => deps.npm(["run", "check-build"]))) !== 0) {
    return 1;
  }
  if (
    (await step("inject license banners into the build output", async () => {
      await injectBanners(root, pkg);
    })) !== 0
  ) {
    return 1;
  }

  // Past this point a kill would leave the release half-done, so ignore signals.
  const ignoreSignal = (): void => undefined;
  process.on("SIGINT", ignoreSignal);
  process.on("SIGQUIT", ignoreSignal);
  process.on("SIGTERM", ignoreSignal);

  if (
    (await step("commit the release", () =>
      deps.git
        .run(["add", "-A"], root)
        .then((code) =>
          code === 0 ? deps.git.run(["commit", "-m", `ci: release v${next}`], root) : code,
        ),
    )) !== 0
  ) {
    return 1;
  }
  if (
    (await step(`tag v${next}`, () =>
      deps.git.run(["tag", "-a", `v${next}`, "-m", next], root),
    )) !== 0
  ) {
    return 1;
  }
  if (
    status.remotes.length > 0 &&
    (await step("push commits and tag", () =>
      deps.git
        .run(["push"], root)
        .then((code) => (code === 0 ? deps.git.run(["push", "origin", `v${next}`], root) : code)),
    )) !== 0
  ) {
    return 1;
  }
  if (options.noPublish) {
    log("release: npm publish skipped (--no-publish); run it when ready");
  } else if ((await step("npm publish", () => deps.npm(["publish"]))) !== 0) {
    return 1;
  }

  if (typeof pkg.homepage === "string" && pkg.homepage.startsWith("https://github.com/")) {
    log("release: prefilled GitHub release link:");
    log(
      `${pkg.homepage}/releases/new?tag=v${next}&title=v${next}&body=${encodeURIComponent(markdown)}`,
    );
  }
  log(`release: v${next} ${options.dryRun ? "planned (dry run)" : "ready"}`);
  return 0;
}
