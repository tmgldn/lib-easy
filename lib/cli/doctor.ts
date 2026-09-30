import { allChecks } from "../check/registry.ts";
import { printLine } from "../util/out.ts";

/** `lib-easy doctor`: sanity-checks the toolchain state, including what is still stubbed. */
export async function runCommand(_args: string[]): Promise<number> {
  const checks = await allChecks();
  const stubbed = checks.filter((check) => check.stubbed);
  printLine("doctor: lib-easy health report");
  for (const check of checks) {
    let state: string;
    if (check.stubbed) {
      state = "STUB";
    } else {
      state = "real";
    }
    printLine(`  ${check.name.padEnd(10)} ${check.description} — ${state}`);
  }
  printLine(`doctor: ${stubbed.length} check(s) still stubbed`);
  return 0;
}
