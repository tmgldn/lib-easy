import { printLine } from "../util/out.ts";
import { runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy coverage`: runs the test suite with coverage. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  printLine("coverage: node --test --experimental-test-coverage", streams);
  const code = await runAttached(
    process.execPath,
    ["--test", "--experimental-test-coverage", "lib/**/*.test.ts"],
    { streams },
  );
  return code ?? 0;
}
