/**
 * `lib-easy sync`: converges a project onto the current lib-easy contract,
 * then runs the checks — the aggregate CI role. `sync --check` is the same
 * report without writing anything: drift is printed as FAIL lines with a
 * hint to run sync. Exit 0 means the project matches the contract and every
 * check passes; 1 means it does not.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../check/run.ts";
import { applyContract, type EntryOutcome } from "../sync/apply.ts";
import { manifestName } from "../sync/contract.ts";
import { configFindings, type Finding } from "../sync/findings.ts";
import { runAttached } from "../util/spawn.ts";

const USAGE = "usage: lib-easy sync [--check]";

async function installIfMissing(root: string): Promise<void> {
  if (!existsSync(join(root, "package.json")) || existsSync(join(root, "node_modules"))) {
    return;
  }
  console.log("sync: node_modules is missing; running npm install");
  await runAttached("npm", ["install"], { cwd: root });
}

/** Prints the outcome lines; true when a --check report found drift. */
function reportOutcomes(outcomes: EntryOutcome[], check: boolean): boolean {
  let failed = false;
  for (const outcome of outcomes) {
    if (outcome.action === "kept" || !check) {
      console.log(`${outcome.action}  ${outcome.target}`);
    } else {
      failed = true;
      console.log(
        `FAIL  ${outcome.target}: ${outcome.reason ?? "drifts from the lib-easy contract"}; run lib-easy sync`,
      );
    }
  }
  return failed;
}

/** Prints the failed findings; true when any finding is not ok. */
function reportFindings(findings: Finding[]): boolean {
  let failed = false;
  for (const finding of findings) {
    if (!finding.ok) {
      failed = true;
      console.log(`FAIL  ${finding.name}: ${finding.message}`);
    }
  }
  return failed;
}

/**
 * After the dependency range was written: tell the user to install, or — right
 * after a fresh bootstrap seeded the manifest — install the toolchain now so
 * the checks below can run.
 */
async function handleRangeChange(root: string, check: boolean): Promise<void> {
  if (check || existsSync(join(root, "node_modules"))) {
    console.log("sync: lib-easy dependency range updated; run `npm install` to install it");
    return;
  }
  await installIfMissing(root);
}

/**
 * The bootstrap every sync run performs before anything else, so a fresh
 * clone or an empty directory can converge in one command: a git repository
 * for the hooks to live in, and installed dependencies for the checks to
 * run. `sync --check` never writes, so it skips all of this.
 */
async function bootstrap(root: string): Promise<void> {
  if (!existsSync(join(root, ".git"))) {
    const code = await runAttached("git", ["init", "-b", "main"], { cwd: root });
    if (code === 0) {
      console.log("created  git repository on branch main");
    }
  }
  await installIfMissing(root);
}

export async function runCommand(argv: string[] = []): Promise<number> {
  const unknown = argv.filter((arg) => arg !== "--check");
  if (unknown.length > 0) {
    console.error(`sync: unknown option "${unknown[0] ?? ""}"`);
    console.error(USAGE);
    return 1;
  }
  const check = argv.includes("--check");
  const root = process.cwd();
  const self = manifestName(root) === "lib-easy";
  if (!check) {
    await bootstrap(root);
  }
  const { outcomes, rangeChanged } = await applyContract(root, { dryRun: check, self });
  let failed = reportOutcomes(outcomes, check);
  if (rangeChanged) {
    await handleRangeChange(root, check);
  }
  failed = reportFindings(await configFindings(root)) || failed;
  const code = await runChecks(root);
  return failed || code !== 0 ? 1 : 0;
}
