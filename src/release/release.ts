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
import { writeChangelogSection } from "../changelog/changelog.ts";
import { configFindings, type PackageJsonLike } from "../sync/findings.ts";
import { readJson, writeJson } from "../util/json.ts";
import { runAttached } from "../util/spawn.ts";
import { injectBanners } from "./banner.ts";
import { type GitStatus, readGitStatus } from "./git.ts";
import { confirmPlan, inferPlan, type ReleasePlan } from "./plan.ts";
import { npmAudit } from "./registry.ts";

/** A release mutation: either reports an exit code, or just completes. */
type ReleaseStepAction = () => Promise<number | null> | Promise<void>;

async function writePackageJsonVersion(root: string, next: string): Promise<void> {
  const path = join(root, "package.json");
  const pkg = await readJson<PackageJsonLike & Record<string, unknown>>(path);
  pkg.version = next;
  await writeJson(path, pkg);
}

/** The git-state preconditions; an exit code when one fails, else null. */
async function gitGate(root: string): Promise<number | null> {
  let status: GitStatus;
  try {
    status = readGitStatus(root);
  } catch (error) {
    console.log(`release: ${error instanceof Error ? error.message : "git failed"}`);
    return 1;
  }
  if (status.branch !== "main") {
    console.log(`release: can only release from main (currently on "${status.branch}")`);
    return 1;
  }
  if (!status.clean) {
    console.log("release: local has uncommitted files");
    return 1;
  }
  if (status.remotes.length === 0) {
    console.log(
      "release: no git remote configured; add one before releasing (the release must be pushed)",
    );
    return 1;
  }
  if (status.upstream === null) {
    console.log("release: main must track origin/main");
    return 1;
  }
  if (status.ahead !== 0 || status.behind !== 0) {
    console.log("release: local is not level with remote; push or pull first");
    return 1;
  }
  console.log("release: fetching remotes");
  const fetch = await runAttached("git", ["fetch", "--all", "--prune"], { cwd: root });
  if (fetch !== 0) {
    console.log("release: git fetch failed");
    return 1;
  }
  return null;
}

/** The config findings and npm audit; an exit code when one fails, else null. */
async function configGate(root: string): Promise<number | null> {
  // Config findings, the same checks lib-easy sync reports.
  const failures = (await configFindings(root)).filter((finding) => !finding.ok);
  if (failures.length > 0) {
    for (const finding of failures) {
      console.log(`release: ${finding.name}: ${finding.message}`);
    }
    return 1;
  }

  // npm audit.
  console.log("release: running npm audit");
  try {
    await npmAudit(root);
  } catch (error) {
    console.log(`release: ${error instanceof Error ? error.message : "npm audit failed"}`);
    return 1;
  }
  return null;
}

/** Everything the release steps run against. */
interface ReleaseRun {
  root: string;
  pkg: PackageJsonLike;
  plan: ReleasePlan;
}

/** The ordered release steps, from the version bump to the pushed tag. */
function releaseSteps(run: ReleaseRun): [description: string, action: ReleaseStepAction][] {
  const { root, pkg, plan } = run;
  const npm = (args: readonly string[]): Promise<number | null> =>
    runAttached("npm", args, { cwd: root });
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
        return npm(["install", "--engine-strict"]);
      },
    ],
    ["run the build", () => npm(["run", "build"])],
    ["run checkBuild", () => npm(["run", "checkBuild"])],
    [
      "inject license banners into the build output",
      async () => {
        await injectBanners(root, pkg);
      },
    ],
    [
      "commit the release",
      async () => {
        const code = await runAttached("git", ["add", "-A"], { cwd: root });
        if (code !== 0) {
          return code;
        }
        return runAttached("git", ["commit", "-m", `ci: release v${plan.next}`], { cwd: root });
      },
    ],
    [
      `tag v${plan.next}`,
      () => runAttached("git", ["tag", "-a", `v${plan.next}`, "-m", plan.next], { cwd: root }),
    ],
    [
      "push commits and tag",
      async () => {
        const code = await runAttached("git", ["push"], { cwd: root });
        if (code !== 0) {
          return code;
        }
        return runAttached("git", ["push", "origin", `v${plan.next}`], { cwd: root });
      },
    ],
  ];
}

/** Runs one step; 1 when it failed, 0 when it completed. */
async function runStep(description: string, action: ReleaseStepAction): Promise<number> {
  const code = await action();
  if (typeof code === "number" && code !== 0) {
    console.log(`release: failed while running: ${description}`);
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
): Promise<number> {
  const ignoreSignal = (): void => undefined;
  process.on("SIGINT", ignoreSignal);
  process.on("SIGQUIT", ignoreSignal);
  process.on("SIGTERM", ignoreSignal);
  try {
    for (const [description, action] of steps) {
      // biome-ignore lint/performance/noAwaitInLoops: release steps run in order and stop at the first failure
      if ((await runStep(description, action)) !== 0) {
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
function finishRelease(pkg: PackageJsonLike, plan: ReleasePlan): number {
  console.log("release: run npm publish when ready");

  if (typeof pkg.homepage === "string" && pkg.homepage.startsWith("https://github.com/")) {
    console.log("release: prefilled GitHub release link:");
    console.log(
      `${pkg.homepage}/releases/new?tag=v${plan.next}&title=v${plan.next}&body=${encodeURIComponent(plan.markdown)}`,
    );
  }
  console.log(`release: v${plan.next} ready`);
  // biome-ignore lint/style/noProcessEnv: npm_command marks the re-run inside npm publish
  if (process?.env?.npm_command !== "publish") {
    console.log("release: to publish, run `npm publish`");
  }
  return 0;
}

/** Plans and executes the release; returns a process exit code. */
export async function runRelease(root: string): Promise<number> {
  // Preconditions.
  if (!existsSync(join(root, "package.json"))) {
    console.log("release: must be run from a package root (package.json not found)");
    return 1;
  }
  const pkg = await readJson<PackageJsonLike>(join(root, "package.json"));

  const blocked = (await gitGate(root)) ?? (await configGate(root));
  if (blocked !== null) {
    return blocked;
  }

  const plan = await inferPlan(root, pkg);
  if (typeof plan === "number") {
    return plan;
  }
  const declined = await confirmPlan(plan);
  if (declined !== null) {
    return declined;
  }
  const run: ReleaseRun = { root, pkg, plan };
  if ((await runSteps(releaseSteps(run))) !== 0) {
    return 1;
  }
  return finishRelease(pkg, plan);
}
