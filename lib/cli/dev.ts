import { stubSaysSuccess } from "../util/stub.ts";

/** `lib-easy dev`: runs `node --test --watch` with coverage if available. Stub until M5. */
export function runCommand(_args: string[]): Promise<number> {
  stubSaysSuccess("dev");
  return Promise.resolve(0);
}
