/** biome-ignore-all lint/style/noExcessiveClassesPerFile: small classes */
import util from "node:util";

export type Output = Array<["stdout", string] | ["stderr", string]>;

export class CliError extends Error {
  exitCode: number;
  output: Output;

  constructor(exitCode: number, output: Output) {
    super();
    this.exitCode = exitCode;
    this.output = output;
  }
}

export class ExpectedError extends Error {
  readonly #message: string;

  constructor(message: string) {
    super();
    this.#message = message;
  }

  [util.inspect.custom]() {
    return this.#message;
  }
}
