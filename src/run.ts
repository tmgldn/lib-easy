import { build } from "./build/build.ts";
import { commitMsg } from "./commitMsg/commitMsg.ts";
import { prePublish } from "./prePublish/prePublish.ts";
import { prePush } from "./prePush/prePush.ts";
import { sanityChecks } from "./sanityChecks/sanityChecks.ts";
import { upgrade } from "./upgrade/upgrade.ts";
import { enforceContract } from "./util/contract.ts";
import { CliError, ExpectedError } from "./util/error.ts";
import { exec, readExec } from "./util/exec.ts";
import { readGitStatus } from "./util/git.ts";
import { version } from "./util/self.ts";

export type { BadgeColour, BadgeEntry, BadgeResolver } from "./util/badges.ts";

function printUsage() {
  console.log(`lib-easy@${version()}
usage:
  (npx) lib-easy <command>
  (npx) le <command>        (if lib-easy has run or installed)

commands:
  test [watch|coverage]     runs tests [in watch mode|printing coverage]
  lint [summary]            looks at source code for potential errors [and summarises them]
  fix [unsafe]              fixes potential errors automatically [even if it is a risky fix]
  build                     compiles code ready for distribution
  upgrade                   upgrades lib-easy one major at a time, migrating and committing each step
  npm-hook <name>           imposed npm entry point (prepublishOnly); not for direct use
  git-hook <name>           imposed git entry point (pre-push, pre-commit, commit-msg)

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

/** knip is optional third-party tooling; only use it when it is installed */
async function knipIsAvailable(): Promise<boolean> {
  return !(await readExec("knip", ["--version"])).exitCode;
}

export async function run(argv: string[]): Promise<number> {
  try {
    const [command, ...rest] = argv;
    if (
      helpOrVersionCommands.has(command ?? "") ||
      rest.some((arg) => helpOrVersionCommands.has(arg))
    ) {
      printUsage();
      return 0;
    }

    if (
      command === "git-hook" &&
      rest[0] === "pre-push" &&
      process.env.LIB_EASY_RELEASE === "1" &&
      process.env.npm_command === "publish"
    ) {
      // the release's own git push triggers this hook; the checks already ran in-process
      // and prePublish regenerates README.md and the badges itself
      console.log("lib-easy: skipping pre-push checks (release in progress)");
      return 0;
    }

    await enforceContract(command ?? ""); // hard-refuses projects more than one major behind
    // Upgrade guards the user's tree before any writes and runs sanityChecks at each required
    // step; running it here first would make that guard reject our own script rewrites.
    if (command !== "upgrade") {
      await sanityChecks();
    }

    if (command === undefined) {
      printUsage();
      return 0;
    }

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
      if (await knipIsAvailable()) {
        await exec("knip");
      }
    } else if (command === "fix") {
      if (rest[0] === "unsafe") {
        if ((await readGitStatus()).hasUnstaged) {
          console.error("You must store all of your changes before running fix unsafe");
          return 1;
        }
        await exec("biome", [...BIOME_LINT_ARGS, "--write", "--unsafe"]);
        if (await knipIsAvailable()) {
          await exec("knip", ["--fix"]);
        }
      } else {
        await exec("biome", [...BIOME_LINT_ARGS, "--write"]);
      }
    } else if (command === "build") {
      await build();
    } else if (command === "upgrade") {
      await upgrade();
    } else if (command === "git-hook") {
      // imposed entry point: the subcommand is the git hook's own filename, verbatim
      const hook = rest[0];
      if (hook === "pre-commit") {
        await exec("biome", [...BIOME_LINT_ARGS]);
      } else if (hook === "commit-msg") {
        await commitMsg(rest.slice(1));
      } else if (hook === "pre-push") {
        await prePush();
      } else {
        console.error(
          `Unknown git hook: ${hook ?? "(none)"}\nexpected: pre-push, pre-commit, commit-msg`,
        );
        return 1;
      }
    } else if (command === "npm-hook") {
      // imposed entry point: the subcommand is npm's lifecycle script name, verbatim
      if (rest[0] !== "prepublishOnly") {
        console.error(`Unknown npm hook: ${rest[0] ?? "(none)"}\nexpected: prepublishOnly`);
        return 1;
      }
      if (process?.env?.npm_command !== "publish") {
        throw new ExpectedError(
          "Do not run this command directly, or move the script." +
            "\nIt is used when running `npm publish`",
        );
      }
      // releases require the pre-push checks to have verifiably just run (the gate in
      // prePublish); the flag also propagates to the pre-push hook triggered by the
      // release's own git push so it skips badge regeneration
      process.env.LIB_EASY_RELEASE = "1";
      await prePublish();
    } else {
      // pre-v1 top-level hook command names: guide stale hooks/scripts to the new forms
      const legacy: Record<string, string> = {
        prePublish: "npm-hook prepublishOnly",
        prePush: "git-hook pre-push",
        preCommit: "git-hook pre-commit",
        commitMsg: "git-hook commit-msg",
      };
      const replacement = legacy[command];
      console.error(
        replacement === undefined
          ? `Unknown command: ${command}`
          : `Unknown command: ${command}` +
              `\nhook commands are namespaced since v1: use "le ${replacement}".` +
              "\nany lib-easy run re-installs fresh hook scripts, so re-run your command now.",
      );
      return 1;
    }
  } catch (error) {
    if (error instanceof CliError) {
      return error.exitCode;
    }
    if (error instanceof ExpectedError) {
      error.print();
    } else {
      console.error(error);
    }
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
      console.error("error in lib-easy:");
      console.error(error);
      process.exit(1);
    });
}
