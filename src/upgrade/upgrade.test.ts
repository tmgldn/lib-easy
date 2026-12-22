import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { pickNextMajor } from "./upgrade.ts";

test("pickNextMajor returns the smallest stable major greater than current", () => {
  deepStrictEqual(pickNextMajor(["0.7.1", "1.0.0", "1.2.3", "2.0.0", "2.1.0", "3.0.0"], 1), 2);
  deepStrictEqual(pickNextMajor(["1.0.0", "2.0.0", "3.0.0"], 0), 1);
});

test("pickNextMajor ignores prereleases and majors not greater than current", () => {
  deepStrictEqual(pickNextMajor(["1.0.0", "2.0.0-beta.1", "2.0.0-canary.3", "1.5.0"], 1), null);
  deepStrictEqual(pickNextMajor(["2.0.0-rc.1", "3.0.0"], 1), 3);
});

test("pickNextMajor returns null when no newer major exists", () => {
  deepStrictEqual(pickNextMajor([], 1), null);
  deepStrictEqual(pickNextMajor(["0.7.1", "1.0.0"], 1), null);
});
