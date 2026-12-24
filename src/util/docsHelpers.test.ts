import { deepStrictEqual } from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getPkgJson } from "./docsHelpers.ts";

test("getPkgJson reads the current package.json on each call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "le-measure-"));
  const previous = process.cwd();
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "first" }));
    process.chdir(dir);
    deepStrictEqual((await getPkgJson()).name, "first");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "second" }));
    deepStrictEqual((await getPkgJson()).name, "second");
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
});
