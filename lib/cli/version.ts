import { libEasyVersion } from "../init/init.ts";
import { printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy version`: prints the version of the running lib-easy. */
export function runCommand(streams: Streams = processStreams): Promise<number> {
  printLine(libEasyVersion(), streams);
  return Promise.resolve(0);
}
