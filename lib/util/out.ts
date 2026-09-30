/** Output helpers. Library code never calls `console` directly; `no-console` is a lint error. */

/** Renders an unknown thrown value as a single-line message. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function print(text: string): void {
  process.stdout.write(text);
}

export function printLine(text: string): void {
  print(`${text}\n`);
}

export function printErr(text: string): void {
  process.stderr.write(text);
}

export function printErrLine(text: string): void {
  printErr(`${text}\n`);
}
