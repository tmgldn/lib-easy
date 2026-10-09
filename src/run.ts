import { commitMsg } from "./commitMsg/commitMsg.ts";
import { prePublish } from "./prePublish/prePublish.ts";
import { prePush } from "./prePush/prePush.ts";
import { sanityChecks } from "./sanityChecks/sanityChecks.ts";
import { CliError, exec } from "./util/exec.ts";
import { readGitStatus } from "./util/git.ts";
import { version } from "./util/self.ts";

function printUsage() {
  console.log(`lib-easy@${version()}
usage: lib-easy <command>

commands:
  test         runs tests once
  watch        runs tests in watch mode
  coverage     runs tests and prints coverage
  lint         looks at source code for potential errors
  lintSummary  summarises potential source code errors
  fix          fixes potential errors automatically where safely possible
  fixUnsafe    fixes potential errors automatically even if risky
  build        runs build (then checks w/ scripts.checkBuild in package.json)`);
}

const helpOrVersionCommands = new Set(["version", "help", "-v", "--version", "-h", "--help"]);

const BIOME_LINT_ARGS = [
  "check",
  "--no-errors-on-unmatched",
  "--error-on-warnings",
  "--max-diagnostics=none",
] as const;

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: unavoidably complex
export async function run(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (
    helpOrVersionCommands.has(command ?? "") ||
    rest.some((arg) => helpOrVersionCommands.has(arg))
  ) {
    printUsage();
    return 0;
  }

  await sanityChecks(); // can throw

  if (command === undefined) {
    printUsage();
    return 0;
  }

  try {
    if (command === "test") {
      await exec("node", ["--test", "src/**/*.test.ts"]);
    } else if (command === "watch") {
      await exec("node", ["--test", "--watch", "src/**/*.test.ts"]);
    } else if (command === "coverage") {
      await exec("node", ["--test", "--experimental-test-coverage", "src/**/*.test.ts"]);
    } else if (command === "lint") {
      await exec("biome", BIOME_LINT_ARGS);
      await exec("knip");
    } else if (command === "lintSummary") {
      await exec("biome", [...BIOME_LINT_ARGS, "--reporter=summary"]);
      await exec("knip");
    } else if (command === "fix") {
      await exec("biome", [...BIOME_LINT_ARGS, "--write"]);
    } else if (command === "fixUnsafe") {
      if ((await readGitStatus()).hasUnstaged) {
        console.error("You must store all of your changes before running fixUnsafe");
        return 1;
      }
      await exec("biome", [...BIOME_LINT_ARGS, "--write", "--unsafe"]);
      await exec("knip", ["--fix"]);
    } else if (command === "commitMsg") {
      await commitMsg(rest);
    } else if (command === "prePush") {
      await prePush();
    } else if (command === "prePublish") {
      await prePush();
      await prePublish();
    } else {
      console.error(`Unknown command: ${command}`);
      return 1;
    }
  } catch (error) {
    if (error instanceof CliError) {
      return error.exitCode;
    }
    console.error(error);
    process.exit(1);
  }
  return 0;
}

// Development entrypoint: `node src/run.ts <command>` runs without a built bin.
if (import.meta.main === true) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(`lib-easy: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    },
  );
}
