import { printLine } from "../util/out.ts";
import { runAttached } from "../util/spawn.ts";

/** `lib-easy dev`: runs `node --test --watch` with coverage when available. */
export async function runCommand(_args: string[]): Promise<number> {
  printLine("dev: node --test --watch (ctrl-c to stop)");
  const code = await runAttached(process.execPath, [
    "--test",
    "--watch",
    "--experimental-test-coverage",
    "lib/**/*.test.ts",
  ]);
  return code ?? 0;
}
