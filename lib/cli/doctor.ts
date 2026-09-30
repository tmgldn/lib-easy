import { allChecks } from "../check/registry.ts";
import { diagnose } from "../doctor/doctor.ts";
import { printLine } from "../util/out.ts";

/** `lib-easy doctor`: sanity-checks the toolchain state, including what is still stubbed. */
export async function runCommand(_args: string[]): Promise<number> {
  const root = process.cwd();
  const findings = await diagnose(root);
  let failed = false;
  printLine("doctor: lib-easy health report");
  for (const finding of findings) {
    if (!finding.ok) {
      failed = true;
    }
    const state = finding.ok ? "ok  " : "FAIL";
    printLine(`  ${state} ${finding.name}: ${finding.message}`);
  }
  const checks = allChecks();
  const stubbed = checks.filter((check) => check.stubbed);
  for (const check of stubbed) {
    printLine(`  STUB ${check.name}: ${check.description}`);
  }
  printLine(`doctor: ${stubbed.length} check(s) still stubbed`);
  if (failed) {
    printLine("doctor: FAILED");
    return 1;
  }
  printLine("doctor: ok");
  return 0;
}
