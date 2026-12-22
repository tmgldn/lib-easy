import { deepStrictEqual, match } from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resetMeasurements } from "./measurements.ts";
import { escapeMarkdownAlt, generateReadme } from "./readme.ts";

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
