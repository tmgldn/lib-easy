import { stubSaysSuccess } from "../util/stub.ts";

/** `lib-easy upgrade`: upgrades lib-easy, running registered codemods. Stub until M8. */
export function runCommand(_args: string[]): Promise<number> {
  stubSaysSuccess("upgrade");
  return Promise.resolve(0);
}
