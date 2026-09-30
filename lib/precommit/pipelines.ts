/**
 * Groups staged files into pipelines, absorbing lint-time's approach: files
 * that need the same command sequence share one pipeline, a file only joins a
 * pipeline whose commands are a supersequence of its own, and `git add` is
 * appended so fixes are re-staged.
 */

import { globToRegex } from "./glob.ts";

export type Instruction = [glob: string, ...commands: string[]];

export interface PipelineEntry {
  filePath: string;
  /** Indexes into the pipeline's commands this file participates in. */
  steps: Set<number>;
}

export interface Pipeline {
  commands: string[];
  entries: PipelineEntry[];
}

/** Globs are relative to the project root and match in any subdirectory. */
export function normalizeGlob(glob: string): string {
  if (glob.startsWith("/")) {
    return glob.slice(1);
  }
  if (glob.startsWith("**/")) {
    return glob;
  }
  return `**/${glob}`;
}

export function instructionsToPipelines(
  instructions: Instruction[],
  filePaths: string[],
): Pipeline[] {
  const fileCommands = new Map<string, string[]>();
  for (const [glob, ...commands] of instructions) {
    const regex = globToRegex(normalizeGlob(glob));
    for (const filePath of filePaths) {
      if (!regex.test(filePath)) {
        continue;
      }
      const accumulated = fileCommands.get(filePath) ?? [];
      accumulated.push(...commands);
      fileCommands.set(filePath, accumulated);
    }
  }

  // Files with more commands join a pipeline first, so shared prefixes merge.
  const sorted = [...fileCommands.entries()].sort(([, a], [, b]) => b.length - a.length);
  const pipelines: Pipeline[] = [];
  for (const [filePath, commands] of sorted) {
    let joined = false;
    for (const pipeline of pipelines) {
      const steps = new Set<number>();
      let matched = 0;
      for (let index = 0; index < pipeline.commands.length; index += 1) {
        if (commands[matched] === pipeline.commands[index]) {
          steps.add(index);
          matched += 1;
          if (matched === commands.length) {
            break;
          }
        }
      }
      if (matched === commands.length) {
        pipeline.entries.push({ filePath, steps });
        joined = true;
        break;
      }
    }
    if (!joined) {
      pipelines.push({
        commands: [...commands],
        entries: [{ filePath, steps: new Set(commands.map((_, index) => index)) }],
      });
    }
  }

  // Whatever a pipeline touches gets re-staged afterwards.
  for (const pipeline of pipelines) {
    pipeline.commands.push("git add");
    const gitAddIndex = pipeline.commands.length - 1;
    for (const entry of pipeline.entries) {
      entry.steps.add(gitAddIndex);
    }
  }
  return pipelines;
}
