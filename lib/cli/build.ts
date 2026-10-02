import { buildProject } from "../build/build.ts";
import { errorMessage, printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy build`: ESM + .d.ts output and CLI bin generation. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  try {
    const result = await buildProject(process.cwd());
    printLine(
      `build: compiled ${result.entrypoints.length} cli entrypoint(s) to ${result.outDir}/`,
      streams,
    );
    for (const bin of result.bins) {
      printLine(`build: generated bin ${bin}`, streams);
    }
    if (result.bins.length === 0) {
      printLine("build: no cli entrypoint exports `run`; no bin generated", streams);
    }
    return 0;
  } catch (error) {
    printLine(`build: ${errorMessage(error)}`, streams);
    return 1;
  }
}
