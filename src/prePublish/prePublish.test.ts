import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { esmOnlyRefusal } from "./prePublish.ts";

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
