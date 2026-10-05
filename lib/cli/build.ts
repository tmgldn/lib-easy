import { buildProject } from "../build/build.ts";
import { errorMessage } from "../util/out.ts";

/** `lib-easy build`: ESM + .d.ts output and CLI bin generation. */
export async function runCommand(): Promise<number> {
  try {
    const result = await buildProject(process.cwd());
    console.log(
      `build: compiled ${result.entrypoints.length} cli entrypoint(s) to ${result.outDir}/`,
    );
    for (const bin of result.bins) {
      console.log(`build: generated bin ${bin}`);
    }
    if (result.bins.length === 0) {
      console.log("build: no cli entrypoint exports `run`; no bin generated");
    }
    return 0;
  } catch (error) {
    console.log(`build: ${errorMessage(error)}`);
    return 1;
  }
}
