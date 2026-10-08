import { readFile } from "node:fs/promises";
import { type CommitProblem, parseCommitMessage } from "../old/commit/commit.ts";
import { CliError } from "../util/exec.ts";

function formatProblems(problems: CommitProblem[]): string {
  return problems.map((item) => `${item.line + 1}:${item.colStart + 1} ${item.message}`).join("\n");
}

export async function commitMsg(argv: string[]): Promise<void> {
  const [messageFile] = argv;
  if (messageFile === undefined) {
    throw new CliError(1, [["stderr", "commitMsg: needs the message file path"]]);
  }
  const message = await readFile(messageFile, "utf8");
  const { commit, problems } = parseCommitMessage(message);
  if (commit === null || problems.length > 0) {
    console.error("commitMsg: rejected");
    console.error(formatProblems(problems));
    // biome-ignore lint/security/noSecrets: the conventional commit grammar, not a credential
    throw new CliError(1, [["stderr", 'commitMsg: expected "<type>[scope][!]: <description>"']]);
  }
}
