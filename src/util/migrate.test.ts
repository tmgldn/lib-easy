import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { LEGACY_SOURCE_REGEX, migrateSourceText } from "./migrate.ts";

test("migrateSourceText swaps legacy delimiters and keeps variable names", () => {
  const result = migrateSourceText("# XZX_PACKAGE_NAME_ZXZ\n\nXZX_BADGE_NPM_ZXZ XZX_LICENCE_ZXZ\n");
  deepStrictEqual(result.migrated, true);
  deepStrictEqual(result.text, "# DYN_PACKAGE_NAME_DYN\n\nDYN_BADGE_NPM_DYN DYN_LICENCE_DYN\n");
});

test("migrateSourceText is idempotent and leaves current text untouched", () => {
  const once = migrateSourceText("XZX_PACKAGE_NAME_ZXZ");
  const twice = migrateSourceText(once.text);
  deepStrictEqual(twice.migrated, false);
  deepStrictEqual(twice.text, "DYN_PACKAGE_NAME_DYN");
  deepStrictEqual(migrateSourceText("plain prose without placeholders").migrated, false);
});

test("LEGACY_SOURCE_REGEX detects legacy delimiters without global state", () => {
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see XZX_BADGE_NPM_ZXZ here"), true);
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see XZX_BADGE_NPM_ZXZ here"), true);
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see DYN_BADGE_NPM_DYN here"), false);
});
