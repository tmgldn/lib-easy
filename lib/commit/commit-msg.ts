import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { printErrLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";
import { formatProblems, parseCommitMessage } from "./commit.ts";

/**
 * Validates the commit message file the git commit-msg hook receives.
 * Returns a process exit code.
 */
export async function commitMsgHook(
  root: string,
  argv: string[],
  streams: Streams = processStreams,
): Promise<number> {
  const [messageFile] = argv;
  if (messageFile === undefined) {
    printErrLine("commit-msg: needs the message file path", streams);
    return 1;
  }
  const message = await readFile(resolve(root, messageFile), "utf8");
  const { commit, problems } = parseCommitMessage(message);
  if (commit === null || problems.length > 0) {
    printErrLine("commit-msg: rejected", streams);
    printErrLine(formatProblems(problems), streams);
    printErrLine('commit-msg: expected "<type>[scope][!]: <description>"', streams);
    return 1;
  }
  return 0;
}
