import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import type { Readable, Writable } from "node:stream";

import { processStreams, type Streams } from "./streams.ts";

export interface CapturedResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** The console attached children inherit; the default is the process one. */
  streams?: Streams;
}

/**
 * The environment children inherit: the caller's override, else the process
 * environment, so spawned tools see the same world their parent runs in.
 */
function childEnv(options?: SpawnOptions): NodeJS.ProcessEnv | Record<string, string | undefined> {
  // biome-ignore lint/style/noProcessEnv: children inherit the parent environment by design
  return options?.env ?? process.env;
}

/** Runs a command synchronously and captures stdout/stderr as utf8. */
export function capture(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): CapturedResult {
  const result = spawnSync(command, args, {
    cwd: options?.cwd,
    env: childEnv(options),
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

function attach(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      resolve(code);
    });
  });
}

/**
 * Forwards a piped child's stdio to custom streams. Node only accepts real
 * file-descriptor streams as stdio entries, so anything else is piped and
 * forwarded; with `stdio: "pipe"` the sockets always exist, even when the
 * spawn itself later fails.
 */
function attachStreams(child: ChildProcess, streams: Streams): void {
  const piped = child as ChildProcess & { stdin: Writable; stdout: Readable; stderr: Readable };
  piped.stdout.pipe(streams.stdout);
  piped.stderr.pipe(streams.stderr);
  streams.stdin.pipe(piped.stdin);
}

/** Runs a command attached to the given streams (interactive or long-running). */
export function runAttached(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): Promise<number | null> {
  const shared = { cwd: options?.cwd, env: childEnv(options) };
  if ((options?.streams ?? processStreams) === processStreams) {
    return attach(spawn(command, args, { ...shared, stdio: "inherit" }));
  }
  const child = spawn(command, args, { ...shared, stdio: "pipe" });
  attachStreams(child, options?.streams as Streams);
  return attach(child);
}

/**
 * Runs a shell command string attached to the given streams, for
 * user-configured commands whose arguments were shell-escaped by the caller.
 */
export function runShellAttached(command: string, options?: SpawnOptions): Promise<number | null> {
  const shared = { cwd: options?.cwd, env: childEnv(options) };
  if ((options?.streams ?? processStreams) === processStreams) {
    return attach(spawn(command, { ...shared, shell: true, stdio: "inherit" }));
  }
  const child = spawn(command, { ...shared, shell: true, stdio: "pipe" });
  attachStreams(child, options?.streams as Streams);
  return attach(child);
}

/** Last lines of captured output, for error messages. */
export function tail(text: string, maxLines = 20): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.slice(-maxLines).join("\n");
}
