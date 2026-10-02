import { diagnose } from "../doctor/doctor.ts";
import { printLine } from "../util/out.ts";

/** `lib-easy doctor`: sanity-checks the toolchain state. */
export async function runCommand(_args: string[]): Promise<number> {
  const findings = await diagnose(process.cwd());
  printLine("doctor: lib-easy health report");
  for (const finding of findings) {
    printLine(`  ${finding.ok ? "ok  " : "FAIL"} ${finding.name}: ${finding.message}`);
  }
  if (findings.some((finding) => !finding.ok)) {
    printLine("doctor: FAILED");
    return 1;
  }
  printLine("doctor: ok");
  return 0;
}
