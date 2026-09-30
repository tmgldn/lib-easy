import { printLine } from "../util/out.ts";
import { runAttached } from "../util/spawn.ts";
import { runCommand as runCheck } from "./check.ts";

/**
 * `lib-easy publish`: the publish flow. There is no external CI, so the full
 * `lib-easy check` must pass before `npm publish` is invoked.
 */
export async function runCommand(args: string[]): Promise<number> {
  const dryRun = args.includes("--dry-run");
  printLine("publish: running the full check first");
  const code = await runCheck([]);
  if (code !== 0) {
    printLine("publish: refused, check failed");
    return 1;
  }
  const npmArgs = ["publish", ...(dryRun ? ["--dry-run"] : [])];
  printLine(`publish: running npm ${npmArgs.join(" ")}`);
  const npmCode = await runAttached("npm", npmArgs);
  if (npmCode !== 0) {
    printLine("publish: npm publish failed");
    return npmCode ?? 1;
  }
  printLine("publish: ok");
  return 0;
}
