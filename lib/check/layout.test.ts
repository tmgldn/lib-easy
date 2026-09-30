import { deepStrictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { createFixture } from "../fixture/fixture.ts";
import { checkLayout } from "./layout.ts";

async function problemsIn(tree: Record<string, string>): Promise<string[]> {
  const fixture = await createFixture("lib-easy-layout-");
  try {
    await fixture.writeTree(tree);
    return await checkLayout(fixture.root);
  } finally {
    await fixture.remove();
  }
}

describe("checkLayout", () => {
  test("clean fixture passes", async () => {
    const problems = await problemsIn({
      "package.json": '{\n  "name": "demo"\n}\n',
      "cli/index.ts": 'export { run } from "../lib/main.ts";\n',
      "lib/main.ts": "export const run = () => 1;\n",
      "lib/main.test.ts": 'import { test } from "node:test";\n',
    });
    deepStrictEqual(problems, []);
  });

  test("api-only library (no cli) passes", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "lib/index.ts": "export const x = 1;\n",
    });
    deepStrictEqual(problems, []);
  });

  test("cli-only library (no lib) passes", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "cli/index.ts": 'export { run } from "somewhere";\n',
    });
    deepStrictEqual(problems, []);
  });

  test("cli file with real logic fails with a specific message", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "cli/index.ts": 'export { run } from "../lib/main.ts";\nconst x = 1;\n',
      "lib/main.ts": "export const run = () => 1;\n",
    });
    deepStrictEqual(problems, [
      'cli/index.ts: only "export ... from" statements are allowed, found VariableStatement',
    ]);
  });

  test("bare export without a module fails", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "cli/index.ts": "export { run };\n",
      "lib/main.ts": "export const run = () => 1;\n",
    });
    deepStrictEqual(problems, [
      'cli/index.ts: only "export ... from" statements are allowed, found ExportDeclaration',
    ]);
  });

  test("stray test file outside lib/ fails", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "cli/index.ts": 'export { run } from "../lib/main.ts";\n',
      "lib/main.ts": "export const run = () => 1;\n",
      "cli/thing.test.ts": 'import { test } from "node:test";\n',
    });
    deepStrictEqual(problems, [
      "cli/thing.test.ts: test files must live under lib/ and match lib/**/*.test.ts",
      'cli/thing.test.ts: only "export ... from" statements are allowed, found ImportDeclaration',
    ]);
  });

  test("root-level test file fails", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "lib/main.ts": "export const x = 1;\n",
      "top.test.ts": 'import { test } from "node:test";\n',
    });
    deepStrictEqual(problems, [
      "top.test.ts: test files must live under lib/ and match lib/**/*.test.ts",
    ]);
  });

  test(".scripts folder fails with a specific message", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "lib/main.ts": "export const x = 1;\n",
      ".scripts/build.sh": "echo hi\n",
    });
    deepStrictEqual(problems, [
      ".scripts: .scripts folders are not allowed; their logic belongs in lib-easy",
    ]);
  });

  test("nested .scripts folder fails", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "lib/main.ts": "export const x = 1;\n",
      "tools/.scripts/x.sh": "echo hi\n",
    });
    deepStrictEqual(problems, [
      "tools/.scripts: .scripts folders are not allowed; their logic belongs in lib-easy",
    ]);
  });

  test("no entrypoint at all fails", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "README.md": "# empty\n",
    });
    deepStrictEqual(problems, ["no entrypoint found: add cli/*.ts or lib/*.ts"]);
  });

  test("multiple problems are all reported", async () => {
    const problems = await problemsIn({
      "package.json": "{}",
      "cli/index.ts": "const x = 1;\n",
      ".scripts/a.sh": "echo hi\n",
    });
    deepStrictEqual(problems, [
      ".scripts: .scripts folders are not allowed; their logic belongs in lib-easy",
      'cli/index.ts: only "export ... from" statements are allowed, found VariableStatement',
    ]);
  });
});
