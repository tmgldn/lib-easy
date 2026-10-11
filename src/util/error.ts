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
  readonly #output: ["stdout" | "stderr", string][];

  constructor(message: string, output: ["stdout" | "stderr", string][] = []) {
    this.#message = message;
    this.#output = output;
  }

  print() {
    for (const [type, str] of this.#output) {
      process[type].write(str);
    }
    if (this.#message) {
      console.error(this.#message);
    }
  }
}
