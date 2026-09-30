import { buildProject } from "../build/build.ts";
import { errorMessage, printLine } from "../util/out.ts";

/** `lib-easy build`: ESM + .d.ts output and CLI bin generation. */
export async function runCommand(_args: string[]): Promise<number> {
  try {
    const result = await buildProject(process.cwd());
    printLine(
      `build: compiled ${result.entrypoints.length} cli entrypoint(s) to ${result.outDir}/`,
    );
    for (const bin of result.bins) {
      printLine(`build: generated bin ${bin}`);
    }
    if (result.bins.length === 0) {
      printLine("build: no cli entrypoint exports `run`; no bin generated");
    }
    return 0;
  } catch (error) {
    printLine(`build: ${errorMessage(error)}`);
    return 1;
  }
}
