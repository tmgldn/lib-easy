import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { formatProblems, parseCommitMessage } from "./commit.ts";

/**
 * Validates the commit message file the git commitMsg hook receives.
 * Returns a process exit code.
 */
export async function commitMsgHook(root: string, argv: string[]): Promise<number> {
  const [messageFile] = argv;
  if (messageFile === undefined) {
    console.error("commitMsg: needs the message file path");
    return 1;
  }
  const message = await readFile(resolve(root, messageFile), "utf8");
  const { commit, problems } = parseCommitMessage(message);
  if (commit === null || problems.length > 0) {
    console.error("commitMsg: rejected");
    console.error(formatProblems(problems));
    // biome-ignore lint/security/noSecrets: the conventional commit grammar, not a credential
    console.error('commitMsg: expected "<type>[scope][!]: <description>"');
    return 1;
  }
  return 0;
}
