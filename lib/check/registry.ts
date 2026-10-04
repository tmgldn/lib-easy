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
  run: (ctx: CheckContext) => void | Promise<void>;
}

interface ToolRun {
  command: string;
  args: readonly string[];
  options: SpawnOptions;
  maxLines?: number;
}

/** Tool output is tailed to this many lines in error messages by default. */
const DEFAULT_MAX_LINES = 20;

/** Runs a tool synchronously; throws with its tailed output when it fails. */
function runTool(label: string, run: ToolRun): void {
  const result = capture(run.command, run.args, run.options);
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    throw new Error(`${label} failed:\n${tail(output, run.maxLines ?? DEFAULT_MAX_LINES)}`);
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
    return runTool("tsc", {
      command: tscBin(),
      args: ["-p", configPath, "--noEmit"],
      options: {},
    });
  },
};

const lintCheck: Check = {
  name: "lint",
  run: (ctx: CheckContext) => {
    if (!existsSync(join(ctx.root, "biome.json"))) {
      throw new Error("biome.json not found");
    }
    return runTool("biome", {
      command: biomeBin(),
      args: ["check", ".", "--error-on-warnings"],
      options: { cwd: ctx.root },
    });
  },
};

const testsCheck: Check = {
  name: "tests",
  run: (ctx: CheckContext) =>
    runTool("tests", {
      command: process.execPath,
      args: ["--test", "lib/**/*.test.ts"],
      options: { cwd: ctx.root },
      maxLines: 40,
    }),
};

export function allChecks(): Check[] {
  return [layoutCheck, typecheckCheck, lintCheck, testsCheck];
}
