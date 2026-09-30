import { printLine } from "./out.ts";

/** Not-yet-built functionality reports success without blocking the local workflow. */
export function stubMessage(name: string): string {
  return `${name}: stub says success`;
}

export function stubSaysSuccess(name: string): void {
  printLine(stubMessage(name));
}
