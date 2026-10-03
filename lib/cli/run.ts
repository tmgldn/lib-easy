import { runChecks } from "../check/run.ts";
import { commitMsgHook } from "../commit/commit-msg.ts";
import { runPrecommit } from "../precommit/precommit.ts";
import { errorMessage, printErrLine, printLine } from "../util/out.ts";
import { libEasyVersion } from "../util/self.ts";
import { processStreams, type Streams } from "../util/streams.ts";
import { runCommand as build } from "./build.ts";
import { runCommand as check } from "./check.ts";
import { runCommand as coverage } from "./coverage.ts";
import { runCommand as dev } from "./dev.ts";
import { runCommand as doctor } from "./doctor.ts";
import { runCommand as init } from "./init.ts";
import { runCommand as prePublish } from "./pre-publish.ts";
import { runCommand as upgrade } from "./upgrade.ts";

type CommandFn = (streams: Streams, argv: string[]) => number | Promise<number>;

/** Prints the version line and the usage. The empty command is the help. */
function help(streams: Streams): number {
  printLine(`lib-easy@${libEasyVersion()}`, streams);
  printLine(usage, streams);
  return 0;
}

const commands: Record<string, CommandFn> = {
  init,
  check,
  doctor,
  upgrade,
  build,
  dev,
  coverage,
  "pre-publish": prePublish,
  // Hidden commands
  "pre-commit": (streams) => runPrecommit(process.cwd(), streams),
  "pre-push": (streams) => runChecks(process.cwd(), streams),
  "commit-msg": (streams, argv) => commitMsgHook(process.cwd(), argv, streams),
};

const usage = `usage: lib-easy <command>

commands:
  init        initialise a lib project in the current directory
  check       run every check (this is the CI)
  doctor      sanity-check the toolchain state
  upgrade     upgrade lib-easy and run pending migrations
  build       build ESM + .d.ts output and CLI bins
  dev         run tests in watch mode
  coverage    run the tests with coverage
  pre-publish run the release flow up to, but not including, npm publish`;

function dispatch(argv: string[], streams: Streams): number | Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined) {
    return help(streams);
  }
  const command = commands[name];
  if (command === undefined) {
    printErrLine(`lib-easy: unknown command "${name}"`, streams);
    printErrLine(usage, streams);
    return 1;
  }
  if (rest[0] === "--help" || rest[0] === "-h") {
    return help(streams);
  }
  return command(streams, rest);
}

/** CLI entrypoint: dispatches a command and returns a process exit code. */
export function run(argv: string[], streams: Streams = processStreams): Promise<number> {
  return Promise.resolve(dispatch(argv, streams));
}

// Development entrypoint: `node lib/cli/run.ts <command>` runs without a built bin.
if (import.meta.main === true) {
  run(process.argv.slice(2), processStreams).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      printErrLine(`lib-easy: ${errorMessage(error)}`, processStreams);
      process.exitCode = 1;
    },
  );
}
