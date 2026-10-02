import { runPrecommit } from "../precommit/precommit.ts";
import { printLine } from "../util/out.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** Bin entrypoint for the git pre-commit hook. */
export async function run(_argv: string[], streams: Streams = processStreams): Promise<number> {
  printLine("pre-commit: linting staged files", streams);
  return runPrecommit(process.cwd(), streams);
}
