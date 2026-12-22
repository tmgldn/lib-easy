import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { contractRefusal } from "./contract.ts";

test("contractRefusal allows a project on the installed major", () => {
  deepStrictEqual(contractRefusal(1, 1, false), null);
});

test("contractRefusal refuses one major behind with the upgrade message", () => {
  const refusal = contractRefusal(0, 1, true);
  deepStrictEqual(typeof refusal, "string");
  deepStrictEqual(refusal?.includes("lib-easy upgrade"), true);
});

test("contractRefusal refuses two or more majors behind with one-at-a-time advice", () => {
  const refusal = contractRefusal(1, 3, true);
  deepStrictEqual(typeof refusal, "string");
  deepStrictEqual(refusal?.includes("one major at a time"), true);
  deepStrictEqual(refusal?.includes("lib-easy upgrade"), true);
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

test("contractRefusal baselines a missing record", () => {
  // missing record + legacy markers: treated as major 0, so one behind installed 1
  deepStrictEqual(typeof contractRefusal(null, 1, true), "string");
  // missing record + no legacy markers: current, proceeds
  deepStrictEqual(contractRefusal(null, 1, false), null);
  // missing record + legacy markers, installed 3: two majors behind
  deepStrictEqual(contractRefusal(null, 3, true)?.includes("one major at a time"), true);
});
