import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { type Instruction, instructionsToPipelines, normalizeGlob } from "./pipelines.ts";

function pipelineOf(instructions: Instruction[], filePaths: string[]) {
  const pipelines = instructionsToPipelines(instructions, filePaths);
  return pipelines.map((pipeline) => ({
    commands: pipeline.commands,
    entries: pipeline.entries.map((entry) => ({
      filePath: entry.filePath,
      steps: [...entry.steps].sort((a, b) => a - b),
    })),
  }));
}

describe("normalizeGlob", () => {
  test("globs match in any subdirectory by default", () => {
    strictEqual(normalizeGlob("*.ts"), "**/*.ts");
    strictEqual(normalizeGlob("**/*.ts"), "**/*.ts");
    strictEqual(normalizeGlob("/lib/*.ts"), "lib/*.ts");
  });
});

describe("instructionsToPipelines", () => {
  test("files with the same commands share a pipeline with git add", () => {
    const instructions: Instruction[] = [["*.ts", "biome check --write"]];
    const result = pipelineOf(instructions, ["a.ts", "b.ts"]);
    deepStrictEqual(result, [
      {
        commands: ["biome check --write", "git add"],
        entries: [
          { filePath: "a.ts", steps: [0, 1] },
          { filePath: "b.ts", steps: [0, 1] },
        ],
      },
    ]);
  });

  test("a file whose commands are a subsequence joins the longer pipeline", () => {
    const instructions: Instruction[] = [
      ["*.md", "fmt", "lint"],
      ["*.txt", "fmt"],
    ];
    const result = pipelineOf(instructions, ["a.md", "b.txt"]);
    strictEqual(result.length, 1);
    deepStrictEqual(result[0]?.commands, ["fmt", "lint", "git add"]);
    // b.txt skipped the lint step but still joined for fmt and git add.
    deepStrictEqual(result[0]?.entries.find((entry) => entry.filePath === "b.txt")?.steps, [0, 2]);
  });

  test("files with different command orders get separate pipelines", () => {
    const instructions: Instruction[] = [
      ["a.txt", "cmd-a"],
      ["b.txt", "cmd-b"],
    ];
    const result = pipelineOf(instructions, ["a.txt", "b.txt"]);
    strictEqual(result.length, 2);
    deepStrictEqual(result[0]?.commands, ["cmd-a", "git add"]);
    deepStrictEqual(result[1]?.commands, ["cmd-b", "git add"]);
  });

  test("a file matching several instructions accumulates commands in order", () => {
    const instructions: Instruction[] = [
      ["*.ts", "cmd-a"],
      ["a.*", "cmd-b"],
    ];
    const result = pipelineOf(instructions, ["a.ts"]);
    strictEqual(result.length, 1);
    deepStrictEqual(result[0]?.commands, ["cmd-a", "cmd-b", "git add"]);
  });

  test("files that match nothing produce no pipelines", () => {
    const result = pipelineOf([["*.md", "cmd"]], ["a.ts"]);
    strictEqual(result.length, 0);
  });
});
