import { type ChildProcess, spawn, spawnSync } from "node:child_process";

export interface CapturedResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdio?: "inherit" | "pipe" | "ignore";
}

export type { ChildProcess };

/** Runs a command synchronously and captures stdout/stderr as utf8. */
export function capture(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): CapturedResult {
  const result = spawnSync(command, args, {
    cwd: options?.cwd,
    env: options?.env === undefined ? process.env : options.env,
    encoding: "utf8",
    stdio: options?.stdio === undefined ? "pipe" : options.stdio,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

/** Runs a command with inherited stdio (interactive or long-running). */
export function runAttached(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(command, args, {
      cwd: options?.cwd,
      env: options?.env === undefined ? process.env : options.env,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code);
    });
  });
}

/**
 * Runs a shell command string with inherited stdio, for user-configured
 * commands whose arguments were shell-escaped by the caller.
 */
export function runShellAttached(command: string, options?: SpawnOptions): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(command, {
      shell: true,
      cwd: options?.cwd,
      env: options?.env === undefined ? process.env : options.env,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code);
    });
  });
}

/** Last lines of captured output, for error messages. */
export function tail(text: string, maxLines = 20): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length <= maxLines) {
    return lines.join("\n");
  }
  return lines.slice(-maxLines).join("\n");
}
