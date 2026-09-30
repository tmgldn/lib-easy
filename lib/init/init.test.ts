import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { allChecks } from "../check/registry.ts";
import { createFixture } from "../fixture/fixture.ts";
import { initProject, linkSelfInto } from "./init.ts";

async function withInitializedFixture(
  name = "demo-lib",
): Promise<{ root: string; written: string[]; cleanup: () => Promise<void> }> {
  const fixture = await createFixture("lib-easy-init-");
  await linkSelfInto(fixture.root);
  const written = await initProject(fixture.root, { name, libEasyVersion: "0.0.1" });
  return {
    root: fixture.root,
    written,
    cleanup: () => fixture.remove(),
  };
}

describe("initProject", () => {
  test("creates the expected file set", async () => {
    const project = await withInitializedFixture();
    try {
      deepStrictEqual(project.written, [
        "package.json",
        "tsconfig.json",
        "tsconfig.build.json",
        "biome.json",
        "cli/index.ts",
        "lib/index.ts",
        "lib/cli/run.ts",
        "lib/index.test.ts",
        ".gitignore",
      ]);
    } finally {
      await project.cleanup();
    }
  });

  test("does not overwrite existing files", async () => {
    const fixture = await createFixture("lib-easy-init-");
    try {
      await fixture.write("package.json", '{\n  "name": "mine"\n}\n');
      const written = await initProject(fixture.root, { name: "demo", libEasyVersion: "0.0.1" });
      strictEqual(written.includes("package.json"), false);
    } finally {
      await fixture.remove();
    }
  });
});

describe("golden invariant: init output passes check", () => {
  test("all checks pass on a freshly initialised project", async () => {
    const project = await withInitializedFixture();
    try {
      const failures: string[] = [];
      for (const check of allChecks()) {
        try {
          await check.run({ root: project.root });
        } catch (error) {
          failures.push(`${check.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      deepStrictEqual(failures, []);
    } finally {
      await project.cleanup();
    }
  });
});
