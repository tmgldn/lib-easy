import { capture, tail } from "../util/spawn.ts";
import type { CheckContext } from "./registry.ts";

/** Check: `node --test` over the lib test glob passes. */
export async function tests(ctx: CheckContext): Promise<void> {
  const result = capture(process.execPath, ["--test", "lib/**/*.test.ts"], {
    cwd: ctx.root,
  });
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    throw new Error(`tests failed:\n${tail(output, 40)}`);
  }
}
