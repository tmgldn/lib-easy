import { runAttached } from "../util/spawn.ts";

/** `lib-easy coverage`: runs the test suite with coverage. */
export async function runCommand(): Promise<number> {
  console.log("coverage: node --test --experimental-test-coverage");
  const code = await runAttached(process.execPath, [
    "--test",
    "--experimental-test-coverage",
    "src/**/*.test.ts",
  ]);
  return code ?? 0;
}
