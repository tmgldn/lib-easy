/**
 * The release flow behind `lib-easy pre-publish`: preconditions (main, clean,
 * remote configured, level with remote), package.json sanity checks,
 * `npm audit`, semantic-release style version inference from the npm registry
 * (with an ownership check when the name is already published) and
 * conventional commits, an interactive confirmation, then version bump,
 * changelog, clean reinstall, build, check-build, license banners, commit,
 * tag and push. `npm publish` is left to the user. `dryRun` plans the
 * release without touching anything.
 */

import { lookup } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeChangelogSection } from "../changelog/changelog.ts";
import { ask } from "../util/ask.ts";
import { readJson, writeJson } from "../util/json.ts";
import { capture, runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";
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

export interface RegistryOwnership {
  /** True when the current npm user may publish the package. */
  owned: boolean;
  /** A hard problem that must refuse the release, e.g. no npm login. */
  error?: string;
  /** A soft problem logged as a warning, e.g. no network. */
  warning?: string;
}

export interface ReleaseDeps {
  resolvePublishedVersion: (name: string, root: string) => Promise<PublishedVersion>;
  resolveRegistryOwnership: (name: string, root: string) => Promise<RegistryOwnership>;
  audit: (root: string) => Promise<void>;
  /**
   * Runs an npm subcommand (install, run, publish) from the project root.
   * Injectable so tests can simulate the whole deploy without side effects.
   */
  npm: (args: readonly string[]) => Promise<number | null>;
  /** Asks the user for confirmation; resolvable with anything. */
  ask: (prompt: string) => Promise<string>;
}

export interface ReleaseOptions {
  dryRun: boolean;
  log: (message: string) => void;
  /** The console the release talks to; the default is the process one. */
  streams?: Streams;
  deps?: Partial<ReleaseDeps>;
}

const FINAL_CHECKLIST = [
  "do you need to update the readme?",
  "would anything be better as a peer dependency?",
  "are the examples in the readme examples for cli/api also tests?",
];

const BRANCH_AB_PATTERN = /^# branch\.ab \+(\d+) -(\d+)$/;
const DOT_SLASH_PREFIX = /^\.\//;

/** A release mutation: either reports an exit code, or just completes. */
type ReleaseStepAction = () => Promise<number | null> | Promise<void>;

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

/**
 * Whether the current npm user may publish a name that already exists on the
 * registry: a package owned by someone else would fail `npm publish` with
 * E403 only after the release was committed and tagged, so it is refused
 * up front. Unreachable registry answers degrade to a warning when offline
 * and to a hard error when the registry is reachable.
 */
export async function resolveRegistryOwnership(
  name: string,
  root: string,
): Promise<RegistryOwnership> {
  const user = capture("npm", ["whoami"], { cwd: root });
  if (user.status !== 0) {
    if (await isOnline()) {
      return { owned: false, error: "not logged into npm; run npm login before releasing" };
    }
    return {
      owned: true,
      warning: "could not reach the npm registry; skipping the ownership check",
    };
  }
  const owners = capture("npm", ["owner", "ls", name], { cwd: root });
  if (owners.status !== 0) {
    if (await isOnline()) {
      return {
        owned: false,
        error: `could not read the owners of "${name}" on the npm registry`,
      };
    }
    return {
      owned: true,
      warning: "could not reach the npm registry; skipping the ownership check",
    };
  }
  const listed = owners.stdout
    .split("\n")
    .map((line) => line.split("<")[0])
    .map((owner) => (owner ?? "").trim().toLowerCase())
    .filter((owner) => owner !== "");
  return { owned: listed.includes(user.stdout.trim().toLowerCase()) };
}

/** Fails unless `npm audit` exits cleanly. */
export async function npmAudit(root: string, streams: Streams = processStreams): Promise<void> {
  const code = await runAttached("npm", ["audit"], { cwd: root, streams });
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

function readGitStatus(root: string): GitStatus {
  const status = capture("git", ["--no-optional-locks", "status", "--porcelain=2", "--branch"], {
    cwd: root,
  });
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
      const match = BRANCH_AB_PATTERN.exec(line.trim());
      if (match !== null) {
        ahead = Number.parseInt(match[1] ?? "0", 10);
        behind = Number.parseInt(match[2] ?? "0", 10);
      }
    } else if (!line.startsWith("# ") && line.trim() !== "") {
      // Header lines all start with "# "; anything else is a worktree change.
      clean = false;
    }
  }
  const remotes = capture("git", ["remote"], { cwd: root })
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
    const path = join(root, relative.replace(DOT_SLASH_PREFIX, ""));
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
  const pkg = await readJson<PackageJsonLike & Record<string, unknown>>(path);
  pkg.version = next;
  await writeJson(path, pkg);
}

/** Plans and (unless dry-run) executes the release; returns a process exit code. */
export async function runRelease(root: string, options: ReleaseOptions): Promise<number> {
  const log = options.log;
  const streams = options.streams ?? processStreams;
  const deps: ReleaseDeps = {
    resolvePublishedVersion,
    resolveRegistryOwnership,
    audit: (auditRoot) => npmAudit(auditRoot, streams),
    npm: (args) => runAttached("npm", args, { cwd: root, streams }),
    ask: (prompt) => ask(prompt, streams),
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
  const pkg = await readJson<PackageJsonLike>(join(root, "package.json"));
  let status: GitStatus;
  try {
    status = readGitStatus(root);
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
  if (status.remotes.length === 0) {
    log("release: no git remote configured; add one before releasing (the release must be pushed)");
    return 1;
  }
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
    const fetch = await runAttached("git", ["fetch", "--all", "--prune"], {
      cwd: root,
      streams,
    });
    if (fetch !== 0) {
      log("release: git fetch failed");
      return 1;
    }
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
  if (published.version !== null) {
    const ownership = await deps.resolveRegistryOwnership(pkg.name ?? "", root);
    if (ownership.error !== undefined) {
      log(`release: ${ownership.error}`);
      return 1;
    }
    if (ownership.warning !== undefined) {
      log(`release: ${ownership.warning}`);
    } else if (!ownership.owned) {
      log(
        `release: "${pkg.name}" is already owned by someone else on the npm registry; pick another name`,
      );
      return 1;
    }
  }
  const prev = published.version ?? NEW_VERSION;
  let commits: Awaited<ReturnType<typeof getCommitsSinceLastTag>>;
  try {
    commits = getCommitsSinceLastTag(root);
  } catch (error) {
    log(`release: ${error instanceof Error ? error.message : "git log failed"}`);
    return 1;
  }
  if (commits.length === 0) {
    // With package.json wiring prepublishOnly to lib-easy, the flow re-runs
    // inside npm publish right after the release commit; a tree already tagged
    // as its own version is a prepared release, not a refusal.
    if (typeof pkg.version === "string" && pkg.version !== "") {
      const prepared = capture("git", ["tag", "--list", `v${pkg.version}`], { cwd: root });
      if (prepared.status === 0 && prepared.stdout.trim() === `v${pkg.version}`) {
        log(`release: v${pkg.version} is already prepared; ready for npm publish`);
        return 0;
      }
    }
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
  const step = async (description: string, action: ReleaseStepAction): Promise<number> => {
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

  const steps: [description: string, action: ReleaseStepAction][] = [
    ["update the version in package.json", () => writePackageJsonVersion(root, next)],
    ["add the release section to CHANGELOG.md", () => writeChangelogSection(root, `## v${next}`)],
    [
      "reinstall dependencies from scratch",
      async () => {
        await rm(join(root, "node_modules"), { recursive: true, force: true });
        return deps.npm(["install", "--engine-strict"]);
      },
    ],
    ["run the build", () => deps.npm(["run", "build"])],
    ["run check-build", () => deps.npm(["run", "check-build"])],
    [
      "inject license banners into the build output",
      async () => {
        await injectBanners(root, pkg);
      },
    ],
  ];

  // Past this point a kill would leave the release half-done, so ignore signals
  // while the steps run; the handlers are removed again so scripted calls in
  // one process do not accumulate listeners.
  const ignoreSignal = (): void => undefined;
  process.on("SIGINT", ignoreSignal);
  process.on("SIGQUIT", ignoreSignal);
  process.on("SIGTERM", ignoreSignal);

  steps.push([
    "commit the release",
    async () => {
      const code = await runAttached("git", ["add", "-A"], { cwd: root, streams });
      if (code !== 0) {
        return code;
      }
      return runAttached("git", ["commit", "-m", `ci: release v${next}`], {
        cwd: root,
        streams,
      });
    },
  ]);
  steps.push([
    `tag v${next}`,
    () => runAttached("git", ["tag", "-a", `v${next}`, "-m", next], { cwd: root, streams }),
  ]);
  steps.push([
    "push commits and tag",
    async () => {
      const code = await runAttached("git", ["push"], { cwd: root, streams });
      if (code !== 0) {
        return code;
      }
      return runAttached("git", ["push", "origin", `v${next}`], { cwd: root, streams });
    },
  ]);

  try {
    for (const [description, action] of steps) {
      if ((await step(description, action)) !== 0) {
        return 1;
      }
    }
  } finally {
    process.removeListener("SIGINT", ignoreSignal);
    process.removeListener("SIGQUIT", ignoreSignal);
    process.removeListener("SIGTERM", ignoreSignal);
  }
  log("release: run npm publish when ready");

  if (typeof pkg.homepage === "string" && pkg.homepage.startsWith("https://github.com/")) {
    log("release: prefilled GitHub release link:");
    log(
      `${pkg.homepage}/releases/new?tag=v${next}&title=v${next}&body=${encodeURIComponent(markdown)}`,
    );
  }
  log(`release: v${next} ${options.dryRun ? "planned (dry run)" : "ready"}`);
  return 0;
}
