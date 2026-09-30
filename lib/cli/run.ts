import { errorMessage, printErrLine, printLine } from "../util/out.ts";
import { runCommand as build } from "./build.ts";
import { runCommand as changelog } from "./changelog.ts";
import { runCommand as check } from "./check.ts";
import { runCommand as dev } from "./dev.ts";
import { runCommand as doctor } from "./doctor.ts";
import { runHook } from "./hook.ts";
import { runCommand as init } from "./init.ts";
import { runCommand as publish } from "./publish.ts";
import { runCommand as upgrade } from "./upgrade.ts";

export type CommandFn = (args: string[]) => Promise<number>;

const commands: Record<string, CommandFn> = {
  init,
  check,
  changelog,
  doctor,
  upgrade,
  build,
  dev,
  publish,
  hook: runHook,
};

const usage = `usage: lib-easy <command> [args]

commands:
  init       initialise a lib project
  check      run every check (this is the CI)
  changelog  generate CHANGELOG.md from conventional commits
  doctor     sanity-check the toolchain state
  upgrade    upgrade lib-easy and run registered codemods
  build      build ESM + .d.ts output and CLI bins
  dev        run tests in watch mode with coverage
  publish    the release flow: check, sanity, audit, version, tag, publish
             (--dry-run plans only, --no-publish stops before the publish)`;

/** CLI entrypoint: dispatches a command and returns a process exit code. */
export function run(argv: string[]): Promise<number> {
  const [name, ...args] = argv;
  if (name === undefined || name === "help" || name === "--help" || name === "-h") {
    printLine(usage);
    if (name === undefined) {
      return Promise.resolve(1);
    }
    return Promise.resolve(0);
  }
  const command = commands[name];
  if (command === undefined) {
    printErrLine(`lib-easy: unknown command "${name}"`);
    printErrLine(usage);
    return Promise.resolve(1);
  }
  return command(args);
}

// Development entrypoint: `node lib/cli/run.ts <command>` runs without a built bin.
if (import.meta.main === true) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      printErrLine(`lib-easy: ${errorMessage(error)}`);
      process.exitCode = 1;
    },
  );
}
