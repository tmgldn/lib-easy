import { runChecks } from "../check/run.ts";
import { runRelease } from "../release/release.ts";

/**
 * `lib-easy prePublish`: the release flow up to (but not including)
 * `npm publish`. There is no external CI, so the full `lib-easy check` must
 * pass first, then the release flow runs: preconditions, sanity checks,
 * audit, version inference, interactive confirmation, version bump,
 * changelog, clean reinstall, build, checkBuild, license banners, commit,
 * tag and push. `npm publish` is run by the user afterwards.
 */
export async function runCommand(): Promise<number> {
  console.log("prePublish: running the full check first");
  const code = await runChecks(process.cwd());
  if (code !== 0) {
    console.log("prePublish: refused, check failed");
    return 1;
  }
  return runRelease(process.cwd());
}
