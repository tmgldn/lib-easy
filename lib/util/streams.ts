import type { Readable, Writable } from "node:stream";

/**
 * The console a lib-easy api method talks to: prompts and prints go to
 * `stdout`/`stderr`, questions are read from `stdin`, and attached child
 * processes inherit these streams. Api methods accept a custom `Streams`
 * so hosts and tests can run them against their own streams; the default
 * is the real process console.
 */
export interface Streams {
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
}

/** The real process console. */
export const processStreams: Streams = {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
};
