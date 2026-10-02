import { runChecks } from "../check/run.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy check`: runs every check in one aggregate command. This is the CI. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  return runChecks(process.cwd(), streams);
}
