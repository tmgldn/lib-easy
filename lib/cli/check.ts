import { allChecks } from "../check/registry.ts";
import { errorMessage, printLine } from "../util/out.ts";

/** `lib-easy check`: runs every check in one aggregate command. This is the CI. */
export async function runCommand(_args: string[]): Promise<number> {
  const checks = await allChecks();
  const ctx = { root: process.cwd() };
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
    if (error !== null) {
      failed = true;
      printLine(`FAIL  ${check.name}: ${errorMessage(error)}`);
    } else if (check.stubbed) {
      printLine(`STUB  ${check.name}`);
    } else {
      printLine(`PASS  ${check.name}`);
    }
  }
  if (failed) {
    printLine("check: FAILED");
    return 1;
  }
  printLine("check: ok");
  return 0;
}
