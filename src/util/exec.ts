import {
  type SpawnOptionsWithStdioTuple,
  type StdioNull,
  type StdioPipe,
  spawn,
} from "node:child_process";
import { COLOUR, Colour, colour } from "./colour.ts";

type Output = Array<["stdout", string] | ["stderr", string]>;

export class CliError extends Error {
  exitCode: number;
  output: Output;

  constructor(exitCode: number, output: Output) {
    super();
    this.exitCode = exitCode;
    this.output = output;
  }
}

export type CliOptions = Omit<SpawnOptionsWithStdioTuple<StdioNull, StdioPipe, StdioPipe>, "stdio">;

const COLOUR_BITS_1 = 4;
const COLOUR_BITS_2 = 8;
const COLOUR_BITS_3 = 24;

type ColourFlag = 0 | "1" | "2" | "3";

function getColourFlag(): ColourFlag {
  const colourDepth: number =
    process.stdout.isTTY && process.stderr.isTTY ? process.stdout[`get${Colour}Depth`]() : 1;
  if (colourDepth >= COLOUR_BITS_3) {
    return "3";
  }
  if (colourDepth >= COLOUR_BITS_2) {
    return "2";
  }
  if (colourDepth >= COLOUR_BITS_1) {
    return "1";
  }
  return 0;
}

/** Primitive function for all cli calls */
function execute(
  command: string,
  args: readonly string[],
  shouldWrite: boolean,
  options?: CliOptions,
): Promise<{ exitCode: number; output: Output }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ["inherit", "pipe", "pipe"],
      // biome-ignore lint/style/noProcessEnv: necessary for this
      env: { ...process.env, ...options?.env },
    });
    const output: Output = [];
    child.stdout.on("data", (data) => {
      if (shouldWrite) {
        process.stdout.write(data);
      }
      output.push(["stdout", data.toString()]);
    });
    child.stderr.on("data", (data) => {
      if (shouldWrite) {
        process.stderr.write(data);
      }
      output.push(["stderr", data.toString()]);
    });
    // the default behaviour for SIGINT and SIGTERM are adequate via inherit - no extra logic needed
    // biome-ignore lint/suspicious/noEmptyBlockStatements: deliberate placeholder noop for ts
    const ref = { onClose: (_: number | null): void => {} };
    ref.onClose = (exitCode: number | null): void => {
      if (typeof exitCode === "number") {
        resolve({ exitCode, output });
      } else {
        // No exit code means the child process was stopped
        // It's unlikely to be from Ctrl-C, since Ctrl-C SIGINTs the parent process
        // We shall emit a SIGTERM code, but could also be SIGKILL
        resolve({ exitCode: 143, output });
      }
      child.off("close", ref.onClose);
    };
    child.on("close", ref.onClose);
  });
}

/** a wrapper around npx to disable extra text and online functionality */
function createNpx(colourFlag: ColourFlag, shouldWrite: boolean, options: CliOptions) {
  return function npx(command: string, args: readonly string[]) {
    return execute(
      "npm",
      [
        ...(colourFlag ? [`--${colour}`, "always"] : []),
        "exec",
        "--quiet",
        "--offline",
        "--",
        command,
        ...args,
      ],
      shouldWrite,
      options,
    );
  };
}

/**
 * Appends the necessary flags and env variables to enable colour/ansi output when needed.
 */
// biome-ignore lint/complexity/useMaxParams: not exposed - used only to deduplicate logic below
async function executeInColour(
  command: string,
  args: readonly string[],
  shouldWrite: boolean,
  options?: CliOptions,
  colourFlag = getColourFlag(),
) {
  const opts: CliOptions = {
    ...options,
    env: { ...options?.env, ...(colourFlag ? { [`FORCE_${COLOUR}`]: colourFlag } : {}) },
  };
  const npx = createNpx(colourFlag, shouldWrite, opts);

  let ps: ReturnType<typeof execute>;
  if (command === "git") {
    ps = execute(
      "git",
      [...(colourFlag && args.length > 0 ? ["-c", `${colour}.ui=always`] : []), ...args],
      shouldWrite,
      opts,
    );
  } else if (command === "node") {
    ps = execute("node", args, shouldWrite, opts);
  } else if (command === "biome") {
    ps = npx("biome", [
      ...args,
      ...(args.some((arg) => !arg.startsWith("-")) ? [`--${colour}s=force`] : []),
    ]);
  } else {
    ps = npx(command, args);
  }

  const { exitCode, output } = await ps;
  if (exitCode) {
    throw new CliError(exitCode, output);
  }
  return { exitCode, output };
}

/**
 * Executes a cli command, printing output (with ANSI colours etc) as it is received.
 *
 * Intended to be used in a script-style implementation.
 *
 * Throws a CliError on a non-zero exit code. Example usage:
 *
 * ```ts
 * try {
 *   await exec(...);
 *   await exec(...);
 *   await exec(...);
 * } catch (error) {
 *   process.exit(code);
 * }
 * ```
 */
export async function exec(
  command: string,
  args: readonly string[] = [],
  options?: CliOptions,
): Promise<void> {
  await executeInColour(command, args, true, options);
}

/**
 * Run a cli command and return its exit code and output.
 *
 * Does not throw an error on a nonzero exit code or early termination.
 */
export async function readExec(
  command: string,
  args: readonly string[],
  options?: CliOptions,
): Promise<{ exitCode: number; output: Output }> {
  try {
    return await executeInColour(command, args, false, options, 0);
  } catch (error) {
    if (error instanceof CliError) {
      return { exitCode: error.exitCode, output: error.output };
    }
    throw error;
  }
}

/**
 * Run a cli command and return its exit code and stdout.
 *
 * Ignores stderr and concatenates into a single string
 */
export async function stdoutExec(
  command: string,
  args: readonly string[],
  options?: CliOptions,
): Promise<{ exitCode: number; stdout: string }> {
  const result = await readExec(command, args, options);
  return {
    exitCode: result.exitCode,
    stdout: result.output
      .filter(([type]) => type === "stdout")
      .map(([, stdout]) => stdout)
      .join(""),
  };
}
