import { deepStrictEqual } from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pkgJson, resetMeasurements } from "./measurements.ts";

test("pkgJson is memoized per process and resettable", async () => {
  const dir = mkdtempSync(join(tmpdir(), "le-measure-"));
  const previous = process.cwd();
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "first" }));
    process.chdir(dir);
    resetMeasurements();
    deepStrictEqual((await pkgJson()).name, "first");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "second" }));
    deepStrictEqual((await pkgJson()).name, "first");
    resetMeasurements();
    deepStrictEqual((await pkgJson()).name, "second");
  } finally {
    process.chdir(previous);
    resetMeasurements();
    rmSync(dir, { recursive: true, force: true });
  }
});
