import type { SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { biomeBin, tscBin } from "../util/bins.ts";
import { capture } from "../util/spawn.ts";

interface Check {
  name: string;
  run: () => void | Promise<void>;
}

interface ToolRun {
  command: string;
  args: readonly string[];
  options?: SpawnOptions;
}

function runTool(label: string, run: ToolRun): void {
  const result = capture(run.command, run.args, run.options);
  if (result.status !== 0) {
    const output = `${result.stdout}${result.stderr}`.trim();
    throw new Error(`${label} failed:\n${output}`);
  }
}

const typecheckCheck: Check = {
  name: "typecheck",
  run: () => {
    const configPath = resolve("tsconfig.json");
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
  run: () => {
    if (!existsSync(resolve("biome.json"))) {
      throw new Error("biome.json not found");
    }
    return runTool("biome", {
      command: biomeBin(),
      args: ["check", ".", "--error-on-warnings"],
    });
  },
};

const testsCheck: Check = {
  name: "tests",
  run: () =>
    runTool("tests", {
      command: process.execPath,
      args: ["--test", "src/**/*.test.ts"],
    }),
};

function allChecks(): Check[] {
  return [typecheckCheck, lintCheck, testsCheck];
}

export async function runChecks(): Promise<number> {
  const checks = allChecks();
  const outcomes = await Promise.all(
    checks.map(async (check) => {
      try {
        await check.run();
        return { check, error: null };
      } catch (error) {
        return { check, error };
      }
    }),
  );
  let failed = false;
  for (const { check, error } of outcomes) {
    if (error === null) {
      console.log(`PASS  ${check.name}`);
    } else {
      failed = true;
      console.log(`FAIL  ${check.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed) {
    console.log("check: FAILED");
    return 1;
  }
  console.log("check: ok");
  return 0;
}
