import { stubSaysSuccess } from "../util/stub.ts";

/** `lib-easy changelog`: generates CHANGELOG.md from conventional commits. Stub until M6. */
export function runCommand(_args: string[]): Promise<number> {
  stubSaysSuccess("changelog");
  return Promise.resolve(0);
}
