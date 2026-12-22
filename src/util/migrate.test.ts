import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { LEGACY_SOURCE_REGEX, migrateScriptValue, migrateSourceText } from "./migrate.ts";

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

test("migrateScriptValue rewrites pre-v1 hook command invocations", () => {
  deepStrictEqual(migrateScriptValue("le prePublish"), "le npm-hook prepublishOnly");
  deepStrictEqual(migrateScriptValue("lib-easy prePush --x"), "lib-easy git-hook pre-push --x");
  deepStrictEqual(migrateScriptValue("le preCommit"), "le git-hook pre-commit");
  deepStrictEqual(migrateScriptValue("le commitMsg"), "le git-hook commit-msg");
  deepStrictEqual(
    migrateScriptValue("le test && le prePublish"),
    "le test && le npm-hook prepublishOnly",
  );
  deepStrictEqual(migrateScriptValue("le test"), "le test");
  deepStrictEqual(migrateScriptValue("echo prePublishing"), "echo prePublishing");
});
