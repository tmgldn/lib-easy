/**
 * `lib-easy preCommit`: runs configured commands against staged files,
 * absorbing lint-time. The config lives in package.json as a `"preCommit"`
 * array of `[glob, ...commands]` entries; matching files are passed to each
 * command, and fixed files are re-staged with `git add`.
 */

import { join } from "node:path";
import { readJson } from "../util/json.ts";
import { capture, runShellAttached } from "../util/spawn.ts";
import { shellEscape } from "./glob.ts";
import { type Instruction, instructionsToPipelines, type Pipeline } from "./pipelines.ts";

/** Chunk argv below this length so `command <files>` never exceeds the OS limit. */
const MAX_ARG_LENGTH = 120_000;

function chunkPaths(command: string, paths: string[]): string[][] {
  const chunks: string[][] = [[]];
  let [active] = chunks;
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
    return { error: 'the "preCommit" config must be an array of [glob, ...commands] entries' };
  }
  const instructions: Instruction[] = [];
  for (const entry of config) {
    if (!Array.isArray(entry) || entry.some((item) => typeof item !== "string")) {
      return { error: 'each "preCommit" entry must be an array of strings' };
    }
    const strings = entry as string[];
    if (strings.length < 2) {
      return { error: `a "preCommit" entry needs a glob and at least one command` };
    }
    const [glob, ...commands] = strings;
    instructions.push([glob ?? "", ...commands] as Instruction);
  }
  return { instructions };
}

/**
 * Every command invocation the pipelines imply: one entry per command with the
 * escaped paths of the files that participate in it, in run order.
 */
function planCommands(pipelines: Pipeline[]): [command: string, paths: string[]][] {
  const planned: [command: string, paths: string[]][] = [];
  for (const pipeline of pipelines) {
    for (const [index, command] of pipeline.commands.entries()) {
      const paths = pipeline.entries
        .filter((entry) => entry.steps.has(index))
        .map((entry) => shellEscape(entry.filePath));
      planned.push([command, paths]);
    }
  }
  return planned;
}

/** Runs the planned commands against their files, chunk by chunk; an exit code. */
async function runCommands(
  root: string,
  planned: [command: string, paths: string[]][],
): Promise<number> {
  for (const [command, paths] of planned) {
    for (const chunk of chunkPaths(command, paths)) {
      const full = `${command} ${chunk.join(" ")}`.trimEnd();
      console.log(`preCommit: ${full}`);
      // biome-ignore lint/performance/noAwaitInLoops: commands must run in order and stop at the first failure
      const code = await runShellAttached(full, { cwd: root });
      if (code !== 0) {
        console.error(`preCommit: "${command}" failed`);
        return 1;
      }
    }
  }
  return 0;
}

/** Runs the staged-file pipelines; returns a process exit code. */
export async function runPreCommit(root: string): Promise<number> {
  let config: unknown;
  try {
    const packageJson = await readJson<{ preCommit?: unknown }>(join(root, "package.json"));
    config = packageJson.preCommit;
  } catch (readError) {
    console.error(
      `preCommit: could not read package.json: ${
        readError instanceof Error ? readError.message : readError
      }`,
    );
    return 1;
  }
  if (config === undefined) {
    console.log('preCommit: no "preCommit" config, nothing to do');
    return 0;
  }
  const { instructions, error } = parseInstructions(config);
  if (instructions === undefined || error !== undefined) {
    console.error(`preCommit: ${error ?? "invalid config"}`);
    return 1;
  }

  const staged = capture("git", ["diff", "--diff-filter=ACM", "--name-only", "--cached"], {
    cwd: root,
  });
  if (staged.status !== 0) {
    console.error("preCommit: git diff failed; is this a git repository?");
    return 1;
  }
  const filePaths = staged.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (filePaths.length === 0) {
    console.log("preCommit: nothing staged");
    return 0;
  }

  const pipelines = instructionsToPipelines(instructions, filePaths);
  return runCommands(root, planCommands(pipelines));
}
