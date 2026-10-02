import { errorMessage, printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";
import { allChecks } from "./registry.ts";

/**
 * The aggregate `lib-easy check`: runs every registered check, prints one
 * PASS/FAIL line per check to the given stdout and returns a process exit
 * code. This is the CI.
 */
export async function runChecks(root: string, streams: Streams = processStreams): Promise<number> {
  const checks = await allChecks();
  const ctx = { root };
  const outcomes = await Promise.all(
    checks.map(async (check) => {
      try {
        await check.run(ctx);
        return { check, error: null };
      } catch (error) {
        return { check, error };
      }
    }),
  );
  let failed = false;
  for (const { check, error } of outcomes) {
    if (error === null) {
      printLine(`PASS  ${check.name}`, streams);
    } else {
      failed = true;
      printLine(`FAIL  ${check.name}: ${errorMessage(error)}`, streams);
    }
  }
  if (failed) {
    printLine("check: FAILED", streams);
    return 1;
  }
  printLine("check: ok", streams);
  return 0;
}
