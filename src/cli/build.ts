import { buildProject } from "../build/build.ts";
import { errorMessage } from "../util/out.ts";

/** `lib-easy build`: ESM + .d.ts output, then the executable bit on the bin targets. */
export async function runCommand(): Promise<number> {
  try {
    const result = await buildProject(process.cwd());
    console.log(`build: compiled to ${result.outDir}/`);
    for (const bin of result.bins) {
      console.log(`build: bin ${bin} is executable`);
    }
    if (result.bins.length === 0) {
      console.log("build: package.json declares no bin");
    }
    return 0;
  } catch (error) {
    console.log(`build: ${errorMessage(error)}`);
    return 1;
  }
}
