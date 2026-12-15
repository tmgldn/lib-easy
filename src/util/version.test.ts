/**
 * Test files must be at least 400 bytes total.
 */

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { getNextVersion, strToVersion, type Version, versionToStr } from "./version.ts";

test("strToVersion and versionToStr", () => {
  deepStrictEqual(
    strToVersion("1.2.3-beta.4"),
    strToVersion(versionToStr(strToVersion("1.2.3-beta.4") as Version)),
  );
  deepStrictEqual("1.2.1-canary.1", versionToStr([1, 2, 1, 0, 1]));
});

test("getNextVersion resets lower components", () => {
  deepStrictEqual(getNextVersion([3, 0, 2], "patch"), [3, 0, 3]);
  deepStrictEqual(getNextVersion([3, 0, 2], "minor"), [3, 1, 0]);
  deepStrictEqual(getNextVersion([3, 0, 2], "major"), [4, 0, 0]);
  deepStrictEqual(getNextVersion([0, 1, 2], "major"), [0, 2, 0]);
  deepStrictEqual(getNextVersion([0, 0, 0], "major"), [0, 1, 0]);
  deepStrictEqual(getNextVersion([0, 1, 2], "minor"), [0, 2, 0]);
  // prerelease versions only advance the sub version
  deepStrictEqual(getNextVersion([1, 2, 3, 1, 4], "minor"), [1, 2, 3, 1, 5]);
  deepStrictEqual(getNextVersion([1, 2, 3, 3, 9], "patch"), [1, 2, 3, 3, 10]);
});
