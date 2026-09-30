import { stubSaysSuccess } from "../util/stub.ts";

/** `lib-easy init`: initialises a lib project. Stub until M3. */
export function runCommand(_args: string[]): Promise<number> {
  stubSaysSuccess("init");
  return Promise.resolve(0);
}
