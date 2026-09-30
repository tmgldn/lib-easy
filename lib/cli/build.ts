import { stubSaysSuccess } from "../util/stub.ts";

/** `lib-easy build`: ESM + .d.ts output and CLI bin generation. Stub until M5. */
export function runCommand(_args: string[]): Promise<number> {
  stubSaysSuccess("build");
  return Promise.resolve(0);
}
