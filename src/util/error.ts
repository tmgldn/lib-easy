/** biome-ignore-all lint/style/noExcessiveClassesPerFile: small classes */
import util from "node:util";

export type Output = Array<["stdout", string] | ["stderr", string]>;

export class CliError {
  exitCode: number;
  output: Output;

  constructor(exitCode: number, output: Output) {
    this.exitCode = exitCode;
    this.output = output;
  }

  [util.inspect.custom]() {
    return "Your code needs fixing";
  }
}

export class ExpectedError {
  readonly #message: string;

  constructor(message: string) {
    this.#message = message;
  }
}
