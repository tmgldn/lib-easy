/**
 * The release flow behind `lib-easy prePublish`: preconditions (main, clean,
 * remote configured, level with remote), package.json sanity checks,
 * `npm audit`, semantic-release style version inference from the npm registry
 * (with an ownership check when the name is already published) and
 * conventional commits, an interactive confirmation, then version bump,
 * changelog, clean reinstall, build, checkBuild, license banners, commit,
 * tag and push. `npm publish` is left to the user.
 */

import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { writeChangelogSection } from "../changelog/changelog.ts";
import { configFindings, type PackageJsonLike } from "../sync/findings.ts";
import { readJson, writeJson } from "../util/json.ts";
import { runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";
import { injectBanners } from "./banner.ts";
import { type GitStatus, readGitStatus } from "./git.ts";
import { confirmPlan, inferPlan, type Logger, type ReleaseDeps, type ReleasePlan } from "./plan.ts";
import { npmAudit, resolvePublishedVersion, resolveRegistryOwnership } from "./registry.ts";

export interface ReleaseOptions {
  log: Logger;
  /** The console the release talks to; the default is the process one. */
  streams?: Streams;
  deps?: Partial<ReleaseDeps>;
}

/** A release mutation: either reports an exit code, or just completes. */
type ReleaseStepAction = () => Promise<number | null> | Promise<void>;

async function writePackageJsonVersion(root: string, next: string): Promise<void> {
  const path = join(root, "package.json");
  const pkg = await readJson<PackageJsonLike & Record<string, unknown>>(path);
  pkg.version = next;
  await writeJson(path, pkg);
}

/** The git-state preconditions; an exit code when one fails, else null. */
async function gitGate(root: string, log: Logger, streams: Streams): Promise<number | null> {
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
  log("release: fetching remotes");
  const fetch = await runAttached("git", ["fetch", "--all", "--prune"], {
    cwd: root,
    streams,
  });
  if (fetch !== 0) {
    log("release: git fetch failed");
    return 1;
  }
  return null;
}

/** The config findings and npm audit; an exit code when one fails, else null. */
async function configGate(root: string, deps: ReleaseDeps, log: Logger): Promise<number | null> {
  // Config findings, the same checks lib-easy sync reports.
  const failures = (await configFindings(root)).filter((finding) => !finding.ok);
  if (failures.length > 0) {
    for (const finding of failures) {
      log(`release: ${finding.name}: ${finding.message}`);
    }
    return 1;
  }

  // npm audit.
  log("release: running npm audit");
  try {
    await deps.audit(root);
  } catch (error) {
    log(`release: ${error instanceof Error ? error.message : "npm audit failed"}`);
    return 1;
  }
  return null;
}

/** Everything the release steps run against. */
interface ReleaseRun {
  root: string;
  pkg: PackageJsonLike;
  plan: ReleasePlan;
  deps: ReleaseDeps;
  streams: Streams;
}

/** The ordered release steps, from the version bump to the pushed tag. */
function releaseSteps(run: ReleaseRun): [description: string, action: ReleaseStepAction][] {
  const { root, pkg, plan, deps, streams } = run;
  return [
    ["update the version in package.json", () => writePackageJsonVersion(root, plan.next)],
    [
      "add the release section to CHANGELOG.md",
      () => writeChangelogSection(root, `## v${plan.next}`),
    ],
    [
      "reinstall dependencies from scratch",
      async () => {
        await rm(join(root, "node_modules"), { recursive: true, force: true });
        return deps.npm(["install", "--engine-strict"]);
      },
    ],
    ["run the build", () => deps.npm(["run", "build"])],
    ["run checkBuild", () => deps.npm(["run", "checkBuild"])],
    [
      "inject license banners into the build output",
      async () => {
        await injectBanners(root, pkg);
      },
    ],
    [
      "commit the release",
      async () => {
        const code = await runAttached("git", ["add", "-A"], { cwd: root, streams });
        if (code !== 0) {
          return code;
        }
        return runAttached("git", ["commit", "-m", `ci: release v${plan.next}`], {
          cwd: root,
          streams,
        });
      },
    ],
    [
      `tag v${plan.next}`,
      () =>
        runAttached("git", ["tag", "-a", `v${plan.next}`, "-m", plan.next], { cwd: root, streams }),
    ],
    [
      "push commits and tag",
      async () => {
        const code = await runAttached("git", ["push"], { cwd: root, streams });
        if (code !== 0) {
          return code;
        }
        return runAttached("git", ["push", "origin", `v${plan.next}`], { cwd: root, streams });
      },
    ],
  ];
}

/** Runs one step; 1 when it failed, 0 when it completed. */
async function runStep(
  description: string,
  action: ReleaseStepAction,
  log: Logger,
): Promise<number> {
  const code = await action();
  if (typeof code === "number" && code !== 0) {
    log(`release: failed while running: ${description}`);
    return 1;
  }
  return 0;
}

/**
 * Runs the steps in order, stopping at the first failure. Past the
 * confirmation a kill would leave the release half-done, so signals are
 * ignored while the steps run; the handlers are removed again so scripted
 * calls in one process do not accumulate listeners.
 */
async function runSteps(
  steps: [description: string, action: ReleaseStepAction][],
  log: Logger,
): Promise<number> {
  const ignoreSignal = (): void => undefined;
  process.on("SIGINT", ignoreSignal);
  process.on("SIGQUIT", ignoreSignal);
  process.on("SIGTERM", ignoreSignal);
  try {
    for (const [description, action] of steps) {
      // biome-ignore lint/performance/noAwaitInLoops: release steps run in order and stop at the first failure
      if ((await runStep(description, action, log)) !== 0) {
        return 1;
      }
    }
  } finally {
    process.removeListener("SIGINT", ignoreSignal);
    process.removeListener("SIGQUIT", ignoreSignal);
    process.removeListener("SIGTERM", ignoreSignal);
  }
  return 0;
}

/** The closing messages: the GitHub release link and how to publish. */
function finishRelease(pkg: PackageJsonLike, plan: ReleasePlan, log: Logger): number {
  log("release: run npm publish when ready");

  if (typeof pkg.homepage === "string" && pkg.homepage.startsWith("https://github.com/")) {
    log("release: prefilled GitHub release link:");
    log(
      `${pkg.homepage}/releases/new?tag=v${plan.next}&title=v${plan.next}&body=${encodeURIComponent(plan.markdown)}`,
    );
  }
  log(`release: v${plan.next} ready`);
  // biome-ignore lint/style/noProcessEnv: npm_command marks the re-run inside npm publish
  if (process?.env?.npm_command !== "publish") {
    log("release: to publish, run `npm publish`");
  }
  return 0;
}
/**
 * Asks the user a question on the given stdin and resolves with the trimmed
 * answer; the prompt is written to the given stdout.
 */
function ask(prompt: string, streams: Streams = processStreams): Promise<string> {
  const readline = createInterface({ input: streams.stdin, output: streams.stdout });
  const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
  return new Promise((resolve) => {
    readline.question(endsWithSpace ? prompt : `${prompt} `, (answer) => {
      readline.close();
      resolve(answer.trim());
    });
  });
}

/** Plans and executes the release; returns a process exit code. */
export async function runRelease(root: string, options: ReleaseOptions): Promise<number> {
  const { log } = options;
  const streams = options.streams ?? processStreams;
  const deps: ReleaseDeps = {
    resolvePublishedVersion,
    resolveRegistryOwnership,
    audit: (auditRoot) => npmAudit(auditRoot, streams),
    npm: (args) => runAttached("npm", args, { cwd: root, streams }),
    ask: (prompt) => ask(prompt, streams),
    ...options.deps,
  };

  // Preconditions.
  if (!existsSync(join(root, "package.json"))) {
    log("release: must be run from a package root (package.json not found)");
    return 1;
  }
  const pkg = await readJson<PackageJsonLike>(join(root, "package.json"));

  const blocked = (await gitGate(root, log, streams)) ?? (await configGate(root, deps, log));
  if (blocked !== null) {
    return blocked;
  }

  const plan = await inferPlan(root, pkg, deps, log);
  if (typeof plan === "number") {
    return plan;
  }
  const declined = await confirmPlan(plan, deps, log);
  if (declined !== null) {
    return declined;
  }
  const run: ReleaseRun = { root, pkg, plan, deps, streams };
  if ((await runSteps(releaseSteps(run), log)) !== 0) {
    return 1;
  }
  return finishRelease(pkg, plan, log);
}
