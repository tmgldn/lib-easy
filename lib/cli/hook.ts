import { readFile } from "node:fs/promises";
import { formatLintErrors, lintCommitMessage } from "../commit/lint.ts";
import { runPrecommit } from "../precommit/precommit.ts";
import { printErrLine, printLine } from "../util/out.ts";
import { runCommand as runCheck } from "./check.ts";

/**
 * `lib-easy hook <name>`: internal command invoked by the generated git hooks.
 * Not meant to be typed by humans.
 */
export async function runHook(args: string[]): Promise<number> {
  const [name, ...rest] = args;
  if (name === undefined) {
    printErrLine("hook: missing hook name");
    return 1;
  }
  if (name === "commit-msg") {
    const messageFile = rest[0];
    if (messageFile === undefined) {
      printErrLine("hook: commit-msg needs the message file path");
      return 1;
    }
    const message = await readFile(messageFile, "utf8");
    const errors = lintCommitMessage(message);
    if (errors.length > 0) {
      printErrLine("commit-msg: rejected");
      printErrLine(formatLintErrors(errors));
      printErrLine('commit-msg: expected "<type>[scope][!]: <description>"');
      return 1;
    }
    return 0;
  }
  if (name === "pre-commit") {
    printLine("pre-commit: linting staged files");
    return runPrecommit(process.cwd());
  }
  if (name === "pre-push") {
    printLine("pre-push: running lib-easy check");
    return runCheck([]);
  }
  printErrLine(`hook: unknown hook "${name}"`);
  return 1;
}
