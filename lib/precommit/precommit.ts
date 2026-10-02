/**
 * `lib-easy precommit`: runs configured commands against staged files,
 * absorbing lint-time. The config lives in package.json as a `"precommit"`
 * array of `[glob, ...commands]` entries; matching files are passed to each
 * command, and fixed files are re-staged with `git add`.
 */

import { join } from "node:path";
import { readJson } from "../util/json.ts";
import { printErrLine, printLine } from "../util/out.ts";
import { capture, runShellAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";
import { shellEscape } from "./glob.ts";
import { type Instruction, instructionsToPipelines } from "./pipelines.ts";

/** Chunk argv below this length so `command <files>` never exceeds the OS limit. */
const MAX_ARG_LENGTH = 120_000;

function chunkPaths(command: string, paths: string[]): string[][] {
  const chunks: string[][] = [[]];
  let active = chunks[0];
  let left = MAX_ARG_LENGTH - command.length;
  if (active === undefined) {
    return chunks;
  }
  for (const path of paths) {
    if (left > path.length || active.length === 0) {
      active.push(path);
      left -= path.length + 1;
    } else {
      active = [path];
      chunks.push(active);
      left = MAX_ARG_LENGTH - command.length - path.length - 1;
    }
  }
  return chunks;
}

function parseInstructions(config: unknown): { instructions?: Instruction[]; error?: string } {
  if (!Array.isArray(config)) {
    return { error: 'the "precommit" config must be an array of [glob, ...commands] entries' };
  }
  const instructions: Instruction[] = [];
  for (const entry of config) {
    if (!Array.isArray(entry) || entry.some((item) => typeof item !== "string")) {
      return { error: 'each "precommit" entry must be an array of strings' };
    }
    const strings = entry as string[];
    if (strings.length < 2) {
      return { error: `a "precommit" entry needs a glob and at least one command` };
    }
    const [glob, ...commands] = strings;
    instructions.push([glob ?? "", ...commands] as Instruction);
  }
  return { instructions };
}

/** Runs the staged-file pipelines; returns a process exit code. */
export async function runPrecommit(
  root: string,
  streams: Streams = processStreams,
): Promise<number> {
  let config: unknown;
  try {
    const packageJson = await readJson<{ precommit?: unknown }>(join(root, "package.json"));
    config = packageJson.precommit;
  } catch (readError) {
    printErrLine(
      `pre-commit: could not read package.json: ${
        readError instanceof Error ? readError.message : readError
      }`,
      streams,
    );
    return 1;
  }
  if (config === undefined) {
    printLine('pre-commit: no "precommit" config, nothing to do', streams);
    return 0;
  }
  const { instructions, error } = parseInstructions(config);
  if (instructions === undefined || error !== undefined) {
    printErrLine(`pre-commit: ${error ?? "invalid config"}`, streams);
    return 1;
  }

  const staged = capture("git", ["diff", "--diff-filter=ACM", "--name-only", "--cached"], {
    cwd: root,
  });
  if (staged.status !== 0) {
    printErrLine("pre-commit: git diff failed; is this a git repository?", streams);
    return 1;
  }
  const filePaths = staged.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (filePaths.length === 0) {
    printLine("pre-commit: nothing staged", streams);
    return 0;
  }

  const pipelines = instructionsToPipelines(instructions, filePaths);
  for (const pipeline of pipelines) {
    for (const [index, command] of pipeline.commands.entries()) {
      const paths = pipeline.entries
        .filter((entry) => entry.steps.has(index))
        .map((entry) => shellEscape(entry.filePath));
      for (const chunk of chunkPaths(command, paths)) {
        const full = `${command} ${chunk.join(" ")}`.trimEnd();
        printLine(`pre-commit: ${full}`, streams);
        const code = await runShellAttached(full, { cwd: root, streams });
        if (code !== 0) {
          printErrLine(`pre-commit: "${command}" failed`, streams);
          return 1;
        }
      }
    }
  }
  return 0;
}
