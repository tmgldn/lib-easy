/**
 * Test files must be at least 400 bytes total.
 */

import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { strToVersion, type Version, versionToStr } from "./version.ts";

test("strToVersion and versionToStr", () => {
  deepStrictEqual(
    strToVersion("1.2.3-beta.4"),
    strToVersion(versionToStr(strToVersion("1.2.3-beta.4") as Version)),
  );
  deepStrictEqual("1.2.1-canary.1", versionToStr([1, 2, 1, 0, 1]));
});
