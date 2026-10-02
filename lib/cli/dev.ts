import { printLine } from "../util/out.ts";
import { runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy dev`: runs `node --test --watch` with coverage when available. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  printLine("dev: node --test --watch (ctrl-c to stop)", streams);
  const code = await runAttached(
    process.execPath,
    ["--test", "--watch", "--experimental-test-coverage", "lib/**/*.test.ts"],
    { streams },
  );
  return code ?? 0;
}
