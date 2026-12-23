import { deepStrictEqual, match } from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resetMeasurements } from "./badgeHelpers.ts";
import { escapeMarkdownAlt, generateReadme } from "./readme.ts";
import { libEasyRoot } from "./self.ts";

test("escapeMarkdownAlt escapes brackets and backslashes", () => {
  deepStrictEqual(escapeMarkdownAlt("a]b[c\\d"), "a\\]b\\[c\\\\d");
});

test("generateReadme uses project resolvers and reads the current package version", async () => {
  const dir = mkdtempSync(join(tmpdir(), "le-readme-"));
  const previous = process.cwd();
  try {
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "fixture", version: "1.2.3", license: "MIT" }),
    );
    writeFileSync(join(dir, "docs/SOURCE.md"), "# DYN_PACKAGE_NAME_DYN\n\nDYN_BADGE_NPM_DYN\n");
    writeFileSync(
      join(dir, "docs/badges.config.mts"),
      `import { readFileSync } from "node:fs";
export default {
  npm: {
    resolve: () => "v" + JSON.parse(readFileSync("package.json", "utf8")).version,
    label: "npm",
    colour: (value) => (value === "v1.2.3" ? "#0f81c1" : "#d56930"),
  },
};
`,
    );
    process.chdir(dir);
    resetMeasurements();

    deepStrictEqual(await generateReadme(), true);
    match(readFileSync("README.md", "utf8"), /!\[npm: v1\.2\.3\]\(docs\/badges\/badge\.npm\.svg\)/);
    match(readFileSync("docs/badges/badge.npm.svg", "utf8"), /#0f81c1/);
    deepStrictEqual(await generateReadme(), false);

    // prePublish updates package.json before generation so project resolvers see the release
    writeFileSync(
      "package.json",
      JSON.stringify({ name: "fixture", version: "2.0.0", license: "MIT" }),
    );
    resetMeasurements();
    deepStrictEqual(await generateReadme(), true);
    match(readFileSync("README.md", "utf8"), /!\[npm: v2\.0\.0\]\(docs\/badges\/badge\.npm\.svg\)/);
    match(readFileSync("docs/badges/badge.npm.svg", "utf8"), /#d56930/);
  } finally {
    process.chdir(previous);
    resetMeasurements();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stock templates match generated README and every badge SVG", async () => {
  const root = libEasyRoot();
  const dir = mkdtempSync(join(tmpdir(), "le-template-parity-"));
  const previous = process.cwd();
  try {
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "fixture", version: "0.1.0", license: "CC BY 4.0" }),
    );
    writeFileSync(
      join(dir, "docs/SOURCE.md"),
      readFileSync(join(root, "template/docs/SOURCE.md.template"), "utf8"),
    );
    const config = readFileSync(join(root, "template/docs/badges.config.mts.template"), "utf8")
      .replace('import type { BadgeEntry } from "lib-easy";', "type BadgeEntry = unknown;")
      .replace('from "lib-easy/helpers"', 'from "./helpers.mts"');
    writeFileSync(join(dir, "docs/badges.config.mts"), config);
    writeFileSync(
      join(dir, "docs/helpers.mts"),
      `import { readFileSync } from "node:fs";
export const coveragePercent = async () => 100;
export const installSize = async () => "987B";
export const pkgJson = async () => JSON.parse(readFileSync("package.json", "utf8"));
`,
    );

    process.chdir(dir);
    resetMeasurements();
    deepStrictEqual(await generateReadme(), true);

    const expectedReadme = readFileSync(
      join(root, "template/README.md.template"),
      "utf8",
    ).replaceAll("INIT_PACKAGE_NAME_INIT", "fixture");
    deepStrictEqual(readFileSync("README.md", "utf8"), expectedReadme);
    for (const key of ["npm", "types", "dependencies", "size", "licence", "coverage"]) {
      deepStrictEqual(
        readFileSync(`docs/badges/badge.${key}.svg`, "utf8"),
        readFileSync(join(root, `template/docs/badges/badge.${key}.svg.template`), "utf8"),
        key,
      );
    }
  } finally {
    process.chdir(previous);
    resetMeasurements();
    rmSync(dir, { recursive: true, force: true });
  }
});
