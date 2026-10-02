/**
 * Output helpers. Library code never calls `console` directly; `no-console`
 * is a lint error. Every print names the streams it writes to, so api
 * methods can talk to any console, not just the process one.
 */

import type { Streams } from "./streams.ts";

/** Renders an unknown thrown value as a single-line message. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function print(text: string, streams: Streams): void {
  streams.stdout.write(text);
}

export function printLine(text: string, streams: Streams): void {
  print(`${text}\n`, streams);
}

export function printErr(text: string, streams: Streams): void {
  streams.stderr.write(text);
}

export function printErrLine(text: string, streams: Streams): void {
  printErr(`${text}\n`, streams);
}
