import { deepStrictEqual } from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { contractRefusal, setRecord } from "./contract.ts";

test("contractRefusal allows a project on the installed major", () => {
  deepStrictEqual(contractRefusal(1, 1, false), null);
});

test("contractRefusal refuses one major behind with the clean-bootstrap command", () => {
  const refusal = contractRefusal(0, 1, true);
  deepStrictEqual(typeof refusal, "string");
  deepStrictEqual(refusal?.includes("npx lib-easy@1 upgrade"), true);
  deepStrictEqual(refusal?.includes("clean tree"), true);
});

test("contractRefusal refuses two or more majors behind with one-at-a-time advice", () => {
  const refusal = contractRefusal(1, 3, true);
  deepStrictEqual(typeof refusal, "string");
  deepStrictEqual(refusal?.includes("one major at a time"), true);
  deepStrictEqual(refusal?.includes("npx lib-easy@3 upgrade"), true);
});

test("contractRefusal refuses a record newer than the installed major", () => {
  const refusal = contractRefusal(2, 1, false);
  deepStrictEqual(typeof refusal, "string");
  deepStrictEqual(refusal?.includes("newer than the installed"), true);
});

test("contractRefusal cross-checks the record against legacy markers", () => {
  const refusal = contractRefusal(1, 1, true);
  deepStrictEqual(typeof refusal, "string");
  deepStrictEqual(refusal?.includes("legacy placeholder syntax"), true);
});

test("contractRefusal treats every missing record as major 0", () => {
  deepStrictEqual(typeof contractRefusal(null, 1, true), "string");
  deepStrictEqual(typeof contractRefusal(null, 1, false), "string");
  deepStrictEqual(contractRefusal(null, 3, false)?.includes("one major at a time"), true);
});

test("setRecord uses the stock manifest position and is idempotent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "le-contract-"));
  const previous = process.cwd();
  try {
    process.chdir(dir);
    writeFileSync(
      "package.json",
      `${JSON.stringify(
        {
          name: "fixture",
          license: "CC BY 4.0",
          scripts: {},
          devDependencies: {},
          libEasySource: 0,
        },
        null,
        2,
      )}\n`,
    );
    await setRecord(1);
    const first = readFileSync("package.json", "utf8");
    deepStrictEqual(Object.keys(JSON.parse(first)), [
      "name",
      "license",
      "libEasySource",
      "scripts",
      "devDependencies",
    ]);
    deepStrictEqual(JSON.parse(first).libEasySource, 1);
    deepStrictEqual(await setRecord(1), false);
    deepStrictEqual(readFileSync("package.json", "utf8"), first);
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
});
