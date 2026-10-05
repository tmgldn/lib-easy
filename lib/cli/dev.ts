import { runAttached } from "../util/spawn.ts";

/** `lib-easy dev`: runs `node --test --watch` over the test glob. */
export async function runCommand(): Promise<number> {
  console.log("dev: node --test --watch (ctrl-c to stop)");
  const code = await runAttached(process.execPath, ["--test", "--watch", "lib/**/*.test.ts"]);
  return code ?? 0;
}
