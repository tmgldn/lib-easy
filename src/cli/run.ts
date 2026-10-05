import { runChecks } from "../check/run.ts";
import { commitMsgHook } from "../commit/commitMsg.ts";
import { runPreCommit } from "../preCommit/preCommit.ts";
import { errorMessage } from "../util/out.ts";
import { libEasyVersion } from "../util/self.ts";
import { runCommand as build } from "./build.ts";
import { runCommand as coverage } from "./coverage.ts";
import { runCommand as dev } from "./dev.ts";
import { runCommand as prePublish } from "./prePublish.ts";
import { runCommand as sync } from "./sync.ts";

type CommandFn = (argv: string[]) => number | Promise<number>;

const usage = `usage: lib-easy <command>

commands:
  build       build ESM + .d.ts output and make the package.json bin targets executable
  dev         run tests in watch mode
  coverage    run the tests with coverage
  sync        converge the project onto the lib-easy contract, then run the checks
  prePublish run the release flow up to, but not including, npm publish

  sync --check is the report-only mode: the drift and the same checks, never writing`;

/** Prints the version line and the usage. The empty command is the help. */
function help(): number {
  console.log(`lib-easy@${libEasyVersion()}`);
  console.log(usage);
  return 0;
}

const commands: Record<string, CommandFn> = {
  build,
  dev,
  coverage,
  sync,
  prePublish,
  // Hidden commands
  preCommit: () => runPreCommit(process.cwd()),
  prePush: () => runChecks(process.cwd()),
  commitMsg: (_argv) => commitMsgHook(process.cwd(), _argv),
};

function dispatch(argv: string[]): number | Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined) {
    return help();
  }
  const command = commands[name];
  if (command === undefined) {
    console.error(`lib-easy: unknown command "${name}"`);
    console.error(usage);
    return 1;
  }
  if (rest[0] === "--help" || rest[0] === "-h") {
    return help();
  }
  return command(rest);
}

/** CLI entrypoint: dispatches a command and returns a process exit code. */
export function run(argv: string[]): Promise<number> {
  return Promise.resolve(dispatch(argv));
}

// Development entrypoint: `node src/cli/run.ts <command>` runs without a built bin.
if (import.meta.main === true) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(`lib-easy: ${errorMessage(error)}`);
      process.exitCode = 1;
    },
  );
}
