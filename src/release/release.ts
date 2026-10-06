import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { writeChangelogSection } from "../changelog/changelog.ts";
import { configFindings, type PackageJsonLike } from "../sync/findings.ts";
import { runAttached } from "../util/spawn.ts";
import { injectBanners } from "./banner.ts";
import { type GitStatus, readGitStatus } from "./git.ts";
import { confirmPlan, inferPlan, type ReleasePlan } from "./plan.ts";
import { npmAudit } from "./registry.ts";

type ReleaseStepAction = () => Promise<number | null> | Promise<void>;

async function writePackageJsonVersion(next: string): Promise<void> {
  let pkg: Record<string, unknown>;
  try {
    const data = JSON.parse(await readFile("package.json", "utf8"));
    if (typeof data !== "object" || !data || Array.isArray(data)) {
      throw new Error("Not valid package.json");
    }
    pkg = data;
  } catch {
    pkg = {};
  }
  pkg.version = next;
  await writeFile("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
}

async function gitGate(): Promise<number | null> {
  let status: GitStatus;
  try {
    status = readGitStatus();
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
  const fetch = await runAttached("git", ["fetch", "--all", "--prune"]);
  if (fetch !== 0) {
    console.log("release: git fetch failed");
    return 1;
  }
  return null;
}

async function configGate(): Promise<number | null> {
  // Config findings, the same checks lib-easy sync reports.
  const failures = (await configFindings()).filter((finding) => !finding.ok);
  if (failures.length > 0) {
    for (const finding of failures) {
      console.log(`release: ${finding.name}: ${finding.message}`);
    }
    return 1;
  }

  // npm audit.
  console.log("release: running npm audit");
  try {
    await npmAudit();
  } catch (error) {
    console.log(`release: ${error instanceof Error ? error.message : "npm audit failed"}`);
    return 1;
  }
  return null;
}

interface ReleaseRun {
  pkg: PackageJsonLike;
  plan: ReleasePlan;
}

function releaseSteps(run: ReleaseRun): [description: string, action: ReleaseStepAction][] {
  const { pkg, plan } = run;
  const npm = (args: readonly string[]): Promise<number | null> => runAttached("npm", args);
  return [
    ["update the version in package.json", () => writePackageJsonVersion(plan.next)],
    ["add the release section to CHANGELOG.md", () => writeChangelogSection(`## v${plan.next}`)],
    [
      "reinstall dependencies from scratch",
      async () => {
        await rm(resolve("node_modules"), { recursive: true, force: true });
        return npm(["install", "--engine-strict"]);
      },
    ],
    ["run the build", () => npm(["run", "build"])],
    ["run checkBuild", () => npm(["run", "checkBuild"])],
    [
      "inject licence banners into the build output",
      async () => {
        await injectBanners(pkg);
      },
    ],
    [
      "commit the release",
      async () => {
        const code = await runAttached("git", ["add", "-A"]);
        if (code !== 0) {
          return code;
        }
        return runAttached("git", ["commit", "-m", `ci: release v${plan.next}`]);
      },
    ],
    [
      `tag v${plan.next}`,
      () => runAttached("git", ["tag", "-a", `v${plan.next}`, "-m", plan.next]),
    ],
    [
      "push commits and tag",
      async () => {
        const code = await runAttached("git", ["push"]);
        if (code !== 0) {
          return code;
        }
        return runAttached("git", ["push", "origin", `v${plan.next}`]);
      },
    ],
  ];
}

async function runStep(description: string, action: ReleaseStepAction): Promise<number> {
  const code = await action();
  if (typeof code === "number" && code !== 0) {
    console.log(`release: failed while running: ${description}`);
    return 1;
  }
  return 0;
}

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
    console.log("release: this command does not actually publish, run `npm publish`");
  }
  return 0;
}

export async function runRelease(): Promise<number> {
  if (!existsSync(resolve("package.json"))) {
    console.log("release: must be run from a package root (package.json not found)");
    return 1;
  }
  const pkg = JSON.parse(await readFile("package.json", "utf8"));
  const blocked = (await gitGate()) ?? (await configGate());
  if (blocked !== null) {
    return blocked;
  }
  const plan = await inferPlan(pkg);
  if (typeof plan === "number") {
    return plan;
  }
  const declined = await confirmPlan(plan);
  if (declined !== null) {
    return declined;
  }
  const run: ReleaseRun = { pkg, plan };
  if ((await runSteps(releaseSteps(run))) !== 0) {
    return 1;
  }
  return finishRelease(pkg, plan);
}
