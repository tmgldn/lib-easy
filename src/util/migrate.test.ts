import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  LEGACY_SOURCE_REGEX,
  migrateNodeEngine,
  migrateScriptValue,
  migrateSourceText,
  migrateStockIndexText,
} from "./migrate.ts";

test("migrateSourceText swaps legacy delimiters and keeps variable names", () => {
  const result = migrateSourceText("# XZX_PACKAGE_NAME_ZXZ\n\nXZX_BADGE_NPM_ZXZ XZX_LICENCE_ZXZ\n");
  deepStrictEqual(result.migrated, true);
  deepStrictEqual(result.text, "# DYN_PACKAGE_NAME_DYN\n\nDYN_BADGE_NPM_DYN DYN_LICENCE_DYN\n");
});

test("migrateSourceText patches exact stock layout and is idempotent", () => {
  const oldText = `# XZX_PACKAGE_NAME_ZXZ

XZX_BADGE_NPM_ZXZ

\`XZX_PACKAGE_NAME_ZXZ\` ...

<!-- e.g. quick intro, v brief motivation -->

## Example

<!-- Manually add example code block here! -->

## Install
`;
  const expected = `# DYN_PACKAGE_NAME_DYN

DYN_BADGE_NPM_DYN

<!-- e.g. quick intro, v brief motivation -->

<!--
## Example

Manually add example code block here!
-->

## Install
`;
  const result = migrateSourceText(oldText);
  deepStrictEqual(result, { text: expected, migrated: true });
  deepStrictEqual(migrateSourceText(result.text), { text: expected, migrated: false });
});

test("migrateSourceText preserves custom prose and comment styles", () => {
  const custom =
    "# XZX_PACKAGE_NAME_ZXZ\n\n`custom tagline`\n\n## Examples\n\nCustom <!-- Manually add example code block here! --> prose\n";
  const result = migrateSourceText(custom);
  deepStrictEqual(result.migrated, true);
  deepStrictEqual(
    result.text,
    "# DYN_PACKAGE_NAME_DYN\n\n`custom tagline`\n\n## Examples\n\nCustom <!-- Manually add example code block here! --> prose\n",
  );
});

test("migrateSourceText leaves current text untouched", () => {
  deepStrictEqual(migrateSourceText("DYN_PACKAGE_NAME_DYN"), {
    text: "DYN_PACKAGE_NAME_DYN",
    migrated: false,
  });
  deepStrictEqual(migrateSourceText("plain prose without placeholders"), {
    text: "plain prose without placeholders",
    migrated: false,
  });
});

test("LEGACY_SOURCE_REGEX detects legacy delimiters without global state", () => {
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see XZX_BADGE_NPM_ZXZ here"), true);
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see XZX_BADGE_NPM_ZXZ here"), true);
  deepStrictEqual(LEGACY_SOURCE_REGEX.test("see DYN_BADGE_NPM_DYN here"), false);
});

test("migrateStockIndexText patches only the exact stock JSDoc line", () => {
  const pkgJson = { name: "fixture", author: { name: "Tom", email: "tom@example.com" } };
  const oldText = `#!/usr/bin/env node
/**!
 * You @license CC-BY-4.0 fixture from Tom <tom@example.com>.
 *
 * Custom prose.
`;
  const expected = `#!/usr/bin/env node
/**!
 * fixture @license CC-BY-4.0 Tom <tom@example.com>.
 *
 * Custom prose.
`;
  const result = migrateStockIndexText(oldText, pkgJson);
  deepStrictEqual(result, { text: expected, migrated: true });
  deepStrictEqual(migrateStockIndexText(result.text, pkgJson), {
    text: expected,
    migrated: false,
  });
  deepStrictEqual(migrateStockIndexText(oldText, { name: "fixture", author: "Tom" }), {
    text: oldText,
    migrated: false,
  });
});

test("migrateNodeEngine updates only the exact stock range and is idempotent", () => {
  const pkgJson = { engines: { node: "^20.11.0 || >=21.2.0" } };
  deepStrictEqual(migrateNodeEngine(pkgJson), true);
  deepStrictEqual(pkgJson.engines.node, "^22.18.0 || >=23.6.0");
  deepStrictEqual(migrateNodeEngine(pkgJson), false);

  const custom = { engines: { node: ">=20.0.0" } };
  deepStrictEqual(migrateNodeEngine(custom), false);
  deepStrictEqual(custom.engines.node, ">=20.0.0");
  deepStrictEqual(migrateNodeEngine({}), false);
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
