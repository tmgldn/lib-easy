import { printLine } from "../util/out.ts";
import { runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy dev`: runs `node --test --watch` over the test glob. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  printLine("dev: node --test --watch (ctrl-c to stop)", streams);
  const code = await runAttached(process.execPath, ["--test", "--watch", "lib/**/*.test.ts"], {
    streams,
  });
  return code ?? 0;
}
