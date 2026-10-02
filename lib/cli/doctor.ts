import { diagnose } from "../doctor/doctor.ts";
import { printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy doctor`: sanity-checks the toolchain state. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  const findings = await diagnose(process.cwd());
  printLine("doctor: lib-easy health report", streams);
  for (const finding of findings) {
    printLine(`  ${finding.ok ? "ok  " : "FAIL"} ${finding.name}: ${finding.message}`, streams);
  }
  if (findings.some((finding) => !finding.ok)) {
    printLine("doctor: FAILED", streams);
    return 1;
  }
  printLine("doctor: ok", streams);
  return 0;
}
