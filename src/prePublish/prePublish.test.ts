import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { BADGE_IMAGE_REGEX } from "./prePublish.ts";

test("BADGE_IMAGE_REGEX counts single-word and screaming-snake badge placeholders", () => {
  deepStrictEqual("DYN_BADGE_NPM_DYN".match(BADGE_IMAGE_REGEX)?.length, 1);
  deepStrictEqual("DYN_BADGE_LICENCE_NAME_DYN".match(BADGE_IMAGE_REGEX)?.length, 1);
  deepStrictEqual(
    "DYN_BADGE_A_DYN DYN_BADGE_MY_AWESOME_BADGE_DYN".match(BADGE_IMAGE_REGEX)?.length,
    2,
  );
  deepStrictEqual("no badges here".match(BADGE_IMAGE_REGEX), null);
});
