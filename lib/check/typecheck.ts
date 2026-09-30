import { existsSync } from "node:fs";
import { join } from "node:path";
import { tscBin } from "../util/bins.ts";
import { capture, tail } from "../util/spawn.ts";
import type { CheckContext } from "./registry.ts";

/** Check: `tsc -p tsconfig.json --noEmit` passes. */
export async function typecheck(ctx: CheckContext): Promise<void> {
  const configPath = join(ctx.root, "tsconfig.json");
  if (!existsSync(configPath)) {
    throw new Error("tsconfig.json not found");
  }
  const result = capture(tscBin(), ["-p", configPath, "--noEmit"]);
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    throw new Error(`tsc failed:\n${tail(output)}`);
  }
}
