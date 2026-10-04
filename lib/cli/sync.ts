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
import { printErrLine, printLine } from "../util/out.ts";
import { runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";

const USAGE = "usage: lib-easy sync [--check]";

async function installIfMissing(root: string, streams: Streams): Promise<void> {
  if (!existsSync(join(root, "package.json")) || existsSync(join(root, "node_modules"))) {
    return;
  }
  printLine("sync: node_modules is missing; running npm install", streams);
  await runAttached("npm", ["install"], { cwd: root, streams });
}

/** Prints the outcome lines; true when a --check report found drift. */
function reportOutcomes(outcomes: EntryOutcome[], check: boolean, streams: Streams): boolean {
  let failed = false;
  for (const outcome of outcomes) {
    if (outcome.action === "kept" || !check) {
      printLine(`${outcome.action}  ${outcome.target}`, streams);
    } else {
      failed = true;
      printLine(
        `FAIL  ${outcome.target}: ${outcome.reason ?? "drifts from the lib-easy contract"}; run lib-easy sync`,
        streams,
      );
    }
  }
  return failed;
}

/** Prints the failed findings; true when any finding is not ok. */
function reportFindings(findings: Finding[], streams: Streams): boolean {
  let failed = false;
  for (const finding of findings) {
    if (!finding.ok) {
      failed = true;
      printLine(`FAIL  ${finding.name}: ${finding.message}`, streams);
    }
  }
  return failed;
}

/**
 * After the dependency range was written: tell the user to install, or — right
 * after a fresh bootstrap seeded the manifest — install the toolchain now so
 * the checks below can run.
 */
async function handleRangeChange(root: string, check: boolean, streams: Streams): Promise<void> {
  if (check || existsSync(join(root, "node_modules"))) {
    printLine("sync: lib-easy dependency range updated; run `npm install` to install it", streams);
    return;
  }
  await installIfMissing(root, streams);
}

/**
 * The bootstrap every sync run performs before anything else, so a fresh
 * clone or an empty directory can converge in one command: a git repository
 * for the hooks to live in, and installed dependencies for the checks to
 * run. `sync --check` never writes, so it skips all of this.
 */
async function bootstrap(root: string, streams: Streams): Promise<void> {
  if (!existsSync(join(root, ".git"))) {
    const code = await runAttached("git", ["init", "-b", "main"], { cwd: root, streams });
    if (code === 0) {
      printLine("created  git repository on branch main", streams);
    }
  }
  await installIfMissing(root, streams);
}

export async function runCommand(
  streams: Streams = processStreams,
  argv: string[] = [],
): Promise<number> {
  const unknown = argv.filter((arg) => arg !== "--check");
  if (unknown.length > 0) {
    printErrLine(`sync: unknown option "${unknown[0] ?? ""}"`, streams);
    printErrLine(USAGE, streams);
    return 1;
  }
  const check = argv.includes("--check");
  const root = process.cwd();
  const self = manifestName(root) === "lib-easy";
  if (!check) {
    await bootstrap(root, streams);
  }
  const { outcomes, rangeChanged } = await applyContract(root, { dryRun: check, self });
  let failed = reportOutcomes(outcomes, check, streams);
  if (rangeChanged) {
    await handleRangeChange(root, check, streams);
  }
  failed = reportFindings(await configFindings(root), streams) || failed;
  const code = await runChecks(root, streams);
  return failed || code !== 0 ? 1 : 0;
}
