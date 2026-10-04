/**
 * `lib-easy sync`: converges a project onto the current lib-easy contract,
 * then runs the checks — the aggregate CI role. `sync --check` is the same
 * report without writing anything: drift is printed as FAIL lines with a
 * hint to run sync. Exit 0 means the project matches the contract and every
 * check passes; 1 means it does not.
 */

import { runChecks } from "../check/run.ts";
import { applyContract } from "../sync/apply.ts";
import { manifestName } from "../sync/contract.ts";
import { configFindings } from "../sync/findings.ts";
import { printErrLine, printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

const USAGE = "usage: lib-easy sync [--check]";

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
  const { outcomes, rangeChanged } = await applyContract(root, { dryRun: check, self });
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
  if (rangeChanged) {
    printLine("sync: lib-easy dependency range updated; run `npm install` to install it", streams);
  }
  for (const finding of await configFindings(root)) {
    if (!finding.ok) {
      failed = true;
      printLine(`FAIL  ${finding.name}: ${finding.message}`, streams);
    }
  }
  const code = await runChecks(root, streams);
  return failed || code !== 0 ? 1 : 0;
}
