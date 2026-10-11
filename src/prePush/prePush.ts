import { build } from "../build/build.ts";
import { exec, readExec } from "../util/exec.ts";

export async function prePush(): Promise<void> {
  if (!(await readExec("knip", ["--version"])).exitCode) {
    await exec("knip");
  }
  await exec("biome", ["ci", "--reporter=concise"]);
  await exec("node", ["--test", "src/**/*.test.ts"]);
  await build();
}
