import { existsSync } from "node:fs";
import { join } from "node:path";
import { biomeBin, tscBin } from "../util/bins.ts";
import { capture, type SpawnOptions, tail } from "../util/spawn.ts";
import { checkLayout } from "./layout.ts";

export interface CheckContext {
  /** Absolute path of the project root being checked. */
  root: string;
}

/** A single named check inside `lib-easy check`. `run` throws on failure. */
export interface Check {
  name: string;
  run: (ctx: CheckContext) => Promise<void>;
}

/** Runs a tool synchronously; throws with its tailed output when it fails. */
async function runTool(
  label: string,
  command: string,
  args: readonly string[],
  options: SpawnOptions,
  maxLines = 20,
): Promise<void> {
  const result = capture(command, args, options);
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    throw new Error(`${label} failed:\n${tail(output, maxLines)}`);
  }
}

const layoutCheck: Check = {
  name: "layout",
  run: async (ctx: CheckContext) => {
    const problems = await checkLayout(ctx.root);
    if (problems.length > 0) {
      throw new Error(problems.join("\n"));
    }
  },
};

const typecheckCheck: Check = {
  name: "typecheck",
  run: (ctx: CheckContext) => {
    const configPath = join(ctx.root, "tsconfig.json");
    if (!existsSync(configPath)) {
      throw new Error("tsconfig.json not found");
    }
    return runTool("tsc", tscBin(), ["-p", configPath, "--noEmit"], {});
  },
};

const lintCheck: Check = {
  name: "lint",
  run: (ctx: CheckContext) => {
    if (!existsSync(join(ctx.root, "biome.json"))) {
      throw new Error("biome.json not found");
    }
    return runTool("biome", biomeBin(), ["check", ".", "--error-on-warnings"], { cwd: ctx.root });
  },
};

const testsCheck: Check = {
  name: "tests",
  run: (ctx: CheckContext) =>
    runTool("tests", process.execPath, ["--test", "lib/**/*.test.ts"], { cwd: ctx.root }, 40),
};

export function allChecks(): Check[] {
  return [layoutCheck, typecheckCheck, lintCheck, testsCheck];
}
