import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { BADGE_IMAGE_REGEX, esmOnlyRefusal } from "./prePublish.ts";

test("esmOnlyRefusal requires type module and an exports map", () => {
  deepStrictEqual(esmOnlyRefusal({ type: "module", exports: { ".": "./dist/index.js" } }), null);
  deepStrictEqual(esmOnlyRefusal({ type: "module", exports: "./dist/index.js" }), null);
  deepStrictEqual(
    esmOnlyRefusal({ exports: { ".": "./dist/index.js" } }),
    'package.json needs "type": "module" (lib-easy projects are ESM-only)',
  );
  deepStrictEqual(
    esmOnlyRefusal({ type: "commonjs", exports: { ".": "./dist/index.js" } }),
    'package.json needs "type": "module" (lib-easy projects are ESM-only)',
  );
  deepStrictEqual(
    esmOnlyRefusal({ type: "module" }),
    "package.json needs an exports map (lib-easy projects are ESM-only)",
  );
  deepStrictEqual(
    esmOnlyRefusal({ type: "module", exports: [] }),
    "package.json needs an exports map (lib-easy projects are ESM-only)",
  );
  deepStrictEqual(
    esmOnlyRefusal({ type: "module", exports: 42 }),
    "package.json needs an exports map (lib-easy projects are ESM-only)",
  );
});

test("BADGE_IMAGE_REGEX counts single-word and screaming-snake badge placeholders", () => {
  deepStrictEqual("DYN_BADGE_NPM_DYN".match(BADGE_IMAGE_REGEX)?.length, 1);
  deepStrictEqual("DYN_BADGE_LICENCE_NAME_DYN".match(BADGE_IMAGE_REGEX)?.length, 1);
  deepStrictEqual(
    "DYN_BADGE_A_DYN DYN_BADGE_MY_AWESOME_BADGE_DYN".match(BADGE_IMAGE_REGEX)?.length,
    2,
  );
  deepStrictEqual("no badges here".match(BADGE_IMAGE_REGEX), null);
});
