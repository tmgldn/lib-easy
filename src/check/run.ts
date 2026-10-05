import { errorMessage } from "../util/out.ts";
import { allChecks } from "./registry.ts";

/**
 * The aggregate `lib-easy check`: runs every registered check, prints one
 * PASS/FAIL line per check and returns a process exit code. This is the CI.
 */
export async function runChecks(root: string): Promise<number> {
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
      console.log(`PASS  ${check.name}`);
    } else {
      failed = true;
      console.log(`FAIL  ${check.name}: ${errorMessage(error)}`);
    }
  }
  if (failed) {
    console.log("check: FAILED");
    return 1;
  }
  console.log("check: ok");
  return 0;
}
