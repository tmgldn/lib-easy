import { type ReleaseDeps, runRelease } from "../release/release.ts";
import { ask } from "../util/ask.ts";
import { printLine } from "../util/out.ts";
import { runCommand as runCheck } from "./check.ts";

/**
 * `lib-easy publish`: the publish flow. There is no external CI, so the full
 * `lib-easy check` must pass first, then the release flow runs: preconditions,
 * sanity checks, audit, version inference, and (unless `--dry-run`) version
 * bump, changelog, build, tag, push and `npm publish`.
 */
export async function runCommand(args: string[], deps?: Partial<ReleaseDeps>): Promise<number> {
  const dryRun = args.includes("--dry-run");
  const noPublish = args.includes("--no-publish");
  printLine("publish: running the full check first");
  const code = await runCheck([]);
  if (code !== 0) {
    printLine("publish: refused, check failed");
    return 1;
  }
  return runRelease(process.cwd(), { dryRun, noPublish, log: printLine, ask, deps });
}
