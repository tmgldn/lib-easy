import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { formatProblems, parseCommitMessage } from "../commit/commit.ts";
import { printErrLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/**
 * Validates the commit message file the git commit-msg hook receives.
 * Returns a process exit code.
 */
export async function commitMsgHook(
  root: string,
  argv: string[],
  streams: Streams = processStreams,
): Promise<number> {
  const messageFile = argv[0];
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

/** Bin entrypoint for the git commit-msg hook. */
export async function run(argv: string[], streams: Streams = processStreams): Promise<number> {
  return commitMsgHook(process.cwd(), argv, streams);
}
