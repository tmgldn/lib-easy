import { runChecks } from "../check/run.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy check`: runs every check in one aggregate command. This is the CI. */
export function runCommand(streams: Streams = processStreams): Promise<number> {
  return Promise.resolve(runChecks(process.cwd(), streams));
}
