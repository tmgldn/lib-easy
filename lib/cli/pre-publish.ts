import { runChecks } from "../check/run.ts";
import { runRelease } from "../release/release.ts";
import { printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/**
 * `lib-easy pre-publish`: the release flow up to (but not including)
 * `npm publish`. There is no external CI, so the full `lib-easy check` must
 * pass first, then the release flow runs: preconditions, sanity checks,
 * audit, version inference, interactive confirmation, version bump,
 * changelog, clean reinstall, build, check-build, license banners, commit,
 * tag and push. `npm publish` is run by the user afterwards.
 */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  printLine("pre-publish: running the full check first", streams);
  const code = await runChecks(process.cwd(), streams);
  if (code !== 0) {
    printLine("pre-publish: refused, check failed", streams);
    return 1;
  }
  return runRelease(process.cwd(), {
    dryRun: false,
    log: (message) => printLine(message, streams),
    streams,
  });
}
