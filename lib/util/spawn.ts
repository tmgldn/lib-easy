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
 * An injectable process executor. The default is the real `node:child_process`;
 * the e2e suite installs one that routes git and npm argv into the mock
 * package sandbox and passes everything else (tsc, biome, node) through.
 */
export interface ProcessExecutor {
  /** Runs a command synchronously, capturing stdout/stderr as utf8. */
  captureSync(command: string, args: readonly string[], options?: SpawnOptions): CapturedResult;
  /** Runs a command with inherited stdio. */
  run(command: string, args: readonly string[], options?: SpawnOptions): Promise<number | null>;
  /** Runs a shell command string with inherited stdio. */
  runShell(command: string, options?: SpawnOptions): Promise<number | null>;
}

let executor: ProcessExecutor | null = null;

/**
 * Installs a process executor consulted by `capture`, `runAttached` and
 * `runShellAttached`; `null` restores the real `node:child_process`.
 */
export function useProcessExecutor(next: ProcessExecutor | null): void {
  executor = next;
}

/** Runs a command synchronously and captures stdout/stderr as utf8. */
export function realCapture(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): CapturedResult {
  const result = spawnSync(command, args, {
    cwd: options?.cwd,
    env: options?.env ?? process.env,
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

/** Runs a command synchronously and captures stdout/stderr as utf8. */
export function capture(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): CapturedResult {
  if (executor !== null) {
    return executor.captureSync(command, args, options);
  }
  return realCapture(command, args, options);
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
export async function realRunAttached(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): Promise<number | null> {
  const shared = { cwd: options?.cwd, env: options?.env ?? process.env };
  if ((options?.streams ?? processStreams) === processStreams) {
    return attach(spawn(command, args, { ...shared, stdio: "inherit" }));
  }
  const child = spawn(command, args, { ...shared, stdio: "pipe" });
  attachStreams(child, options?.streams as Streams);
  return attach(child);
}

/** Runs a command attached to the given streams (interactive or long-running). */
export function runAttached(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): Promise<number | null> {
  if (executor !== null) {
    return executor.run(command, args, options);
  }
  return realRunAttached(command, args, options);
}

/**
 * Runs a shell command string attached to the given streams, for
 * user-configured commands whose arguments were shell-escaped by the caller.
 */
export async function realRunShellAttached(
  command: string,
  options?: SpawnOptions,
): Promise<number | null> {
  const shared = { cwd: options?.cwd, env: options?.env ?? process.env };
  if ((options?.streams ?? processStreams) === processStreams) {
    return attach(spawn(command, { ...shared, shell: true, stdio: "inherit" }));
  }
  const child = spawn(command, { ...shared, shell: true, stdio: "pipe" });
  attachStreams(child, options?.streams as Streams);
  return attach(child);
}

/**
 * Runs a shell command string attached to the given streams, for
 * user-configured commands whose arguments were shell-escaped by the caller.
 */
export function runShellAttached(command: string, options?: SpawnOptions): Promise<number | null> {
  if (executor !== null) {
    return executor.runShell(command, options);
  }
  return realRunShellAttached(command, options);
}

/** Last lines of captured output, for error messages. */
export function tail(text: string, maxLines = 20): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.slice(-maxLines).join("\n");
}
