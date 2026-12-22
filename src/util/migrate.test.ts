import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { LEGACY_SOURCE_REGEX, migrateSourceText } from "./migrate.ts";

test("migrateSourceText swaps legacy delimiters and keeps variable names", () => {
  const result = migrateSourceText("# XZX_PACKAGE_NAME_ZXZ\n\nXZX_BADGE_NPM_ZXZ XZX_LICENCE_ZXZ\n");
  deepStrictEqual(result.migrated, true);
  deepStrictEqual(result.text, "# ABC_PACKAGE_NAME_XYZ\n\nABC_BADGE_NPM_XYZ ABC_LICENCE_XYZ\n");
});

test("migrateSourceText is idempotent and leaves current text untouched", () => {
  const once = migrateSourceText("XZX_PACKAGE_NAME_ZXZ");
  const twice = migrateSourceText(once.text);
  deepStrictEqual(twice.migrated, false);
  deepStrictEqual(twice.text, "ABC_PACKAGE_NAME_XYZ");
  deepStrictEqual(migrateSourceText("plain prose without placeholders").migrated, false);
});

test("LEGACY_SOURCE_REGEX detects legacy delimiters without global state", () => {
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see XZX_BADGE_NPM_ZXZ here"), true);
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see XZX_BADGE_NPM_ZXZ here"), true);
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see ABC_BADGE_NPM_XYZ here"), false);
});
