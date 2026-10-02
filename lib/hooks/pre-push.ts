import { runChecks } from "../check/run.ts";
import { printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** Bin entrypoint for the git pre-push hook. */
export async function run(
  _argv: string[],
  streams: Streams = processStreams,
): Promise<number> {
  printLine("pre-push: running lib-easy check", streams);
  return runChecks(process.cwd(), streams);
}
