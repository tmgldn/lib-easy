import { readFile } from "node:fs/promises";
import { type CommitProblem, parseCommitMessage } from "../commit/commit.ts";
import { ExpectedError } from "../util/error.ts";

function formatProblems(problems: CommitProblem[]): string {
  return problems
    .map((item) => `  ${item.line + 1}:${item.colStart + 1} ${item.message}`)
    .join("\n");
}

export async function commitMsg(argv: string[]): Promise<void> {
  const [messageFile] = argv;
  if (messageFile === undefined) {
    throw new ExpectedError("commitMsg needs the message file path");
  }
  const message = await readFile(messageFile, "utf8");
  const { commit, problems } = parseCommitMessage(message);
  if (commit === null || problems.length > 0) {
    console.error("commit message rejected:");
    console.error(formatProblems(problems));
    // biome-ignore lint/security/noSecrets: the conventional commit grammar, not a credential
    throw new ExpectedError('commitMsg: expected "<type>[scope][!]: <description>"');
  }
}
