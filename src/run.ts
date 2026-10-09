import { commitMsg } from "./commitMsg/commitMsg.ts";
import { prePublish } from "./prePublish/prePublish.ts";
import { prePush } from "./prePush/prePush.ts";
import { sanityChecks } from "./sanityChecks/sanityChecks.ts";
import { CliError } from "./util/error.ts";
import { exec } from "./util/exec.ts";
import { readGitStatus } from "./util/git.ts";
import { version } from "./util/self.ts";

function printUsage() {
  console.log(`lib-easy@${version()}
usage:
  (npx) lib-easy <command>
  (npx) le <command>        (if lib-easy has run or installed)

commands:
  test [watch|coverage]     runs tests [in watch mode|printing coverage]
  lint [summary]            looks at source code for potential errors [and summarises them]
  fix [unsafe]              fixes potential errors automatically [even if it is a risky fix]
  build                     runs build (then checks w/ scripts.checkBuild in package.json)

examples:
  (npx) lib-easy            (initialises new project or checks existing)
  (npx) lib-easy help       (this message, same with version)
  (npx) le lint summary     (if lib-easy has run or installed)
  npm run test watch        (if lib-easy has run)`);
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

  await sanityChecks(); // can throw to avoid destructive actions but rarely does

  console.log("hi");

  if (command === undefined) {
    printUsage();
    return 0;
  }

  try {
    if (command === "test") {
      const testArgs: string[] = [];
      if (rest[0] === "coverage") {
        testArgs.push("--experimental-test-coverage");
      } else if (rest[0] === "watch") {
        testArgs.push("--watch");
      }
      await exec("node", ["--test", ...testArgs, "src/**/*.test.ts"]);
    } else if (command === "lint") {
      await exec("biome", [
        ...BIOME_LINT_ARGS,
        ...(rest[0] === "summary" ? ["--reporter=summary"] : []),
      ]);
      await exec("knip");
    } else if (command === "fix") {
      if (rest[0] === "unsafe") {
        if ((await readGitStatus()).hasUnstaged) {
          console.error("You must store all of your changes before running fix unsafe");
          return 1;
        }
        await exec("biome", [...BIOME_LINT_ARGS, "--write", "--unsafe"]);
        await exec("knip", ["--fix"]);
      } else {
        await exec("biome", [...BIOME_LINT_ARGS, "--write"]);
      }
    } else if (command === "commitMsg") {
      await commitMsg(rest);
    } else if (command === "prePush") {
      console.log(":)");
      await prePush();
    } else if (command === "prePublish") {
      await prePush();
      await prePublish();
    } else {
      console.error(`Unknown command: ${command}`);
      return 1;
    }
  } catch (error) {
    console.log(">>>");
    if (error instanceof CliError) {
      return error.exitCode;
    }
    console.error(error);
    return 1;
  }
  return 0;
}

// Development entrypoint: `node src/run.ts <command>` runs without a built bin.
if (import.meta.main === true) {
  run(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((error: unknown) => {
      console.error("lib-easy:");
      console.error(error);
      process.exit(1);
    });
}
