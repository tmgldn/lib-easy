import { existsSync } from "node:fs";
import { join } from "node:path";
import { biomeBin } from "../util/bins.ts";
import { capture, tail } from "../util/spawn.ts";
import type { CheckContext } from "./registry.ts";

/** Check: `biome check .` passes. */
export async function lint(ctx: CheckContext): Promise<void> {
  const configPath = join(ctx.root, "biome.json");
  if (!existsSync(configPath)) {
    throw new Error("biome.json not found");
  }
  const result = capture(biomeBin(), ["check", "."], { cwd: ctx.root });
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    throw new Error(`biome failed:\n${tail(output)}`);
  }
}
