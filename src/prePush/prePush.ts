import { exec, readExec } from "../util/exec.ts";

export async function prePush(): Promise<void> {
  if (!(await readExec("knip", ["--version"])).exitCode) {
    await exec("knip");
  }
  await exec("tsc");
  await exec("biome", ["ci", "--reporter=concise"]);
  // todo: find way to dedupe this (equivalent to lib-easy test coverage)
  await exec("node", ["--test", "--experimental-test-coverage", "src/**/*.test.ts"]);
}
