import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { buildChangelogMarkdown, planChangelog } from "./changelog.ts";

test("buildChangelogMarkdown groups, dedupes and filters commits", () => {
  deepStrictEqual(
    buildChangelogMarkdown([
      { header: "feat: add x", semver: "minor" },
      { header: "feat: add x", semver: "minor" },
      { header: "fix: y", semver: "patch" },
      { header: "chore bump", semver: "patch" },
      { header: "feat!: break z", semver: "major" },
    ]),
    "### Major changes (breaking)\n\n- feat!: break z\n\n### Feature updates\n\n- feat: add x\n\n### Fixes and internal changes\n\n- fix: y",
  );
  deepStrictEqual(buildChangelogMarkdown([]), "");
});

test("planChangelog auto-generates when there is no Unreleased section", () => {
  const plan = planChangelog("# Changelog\n\n## v1.0.0\n\n- old\n", "1.1.0", "- generated");
  deepStrictEqual(plan.markdown, "- generated");
  deepStrictEqual(plan.content, "# Changelog\n\n## v1.1.0\n\n- generated\n\n## v1.0.0\n\n- old\n");
});

test("planChangelog stamps an Unreleased section verbatim", () => {
  const plan = planChangelog(
    "# Changelog\n\n## Unreleased\n\n- my curated words\n\n## v1.0.0\n\n- old\n",
    "1.1.0",
    "- generated",
  );
  deepStrictEqual(plan.markdown, "- my curated words");
  deepStrictEqual(
    plan.content,
    "# Changelog\n\n## v1.1.0\n\n- my curated words\n\n## v1.0.0\n\n- old\n",
  );
});

test("planChangelog writes nothing when the version is already stamped", () => {
  const plan = planChangelog(
    "# Changelog\n\n## v1.1.0\n\n- shipped\n\n## v1.0.0\n\n- old\n",
    "1.1.0",
    "- generated",
  );
  deepStrictEqual(plan.content, null);
  deepStrictEqual(plan.markdown, "- shipped");
});

test("planChangelog creates the file when missing", () => {
  const plan = planChangelog("", "1.0.0", "- generated");
  deepStrictEqual(plan.content, "# Changelog\n\n## v1.0.0\n\n- generated\n");
  deepStrictEqual(plan.markdown, "- generated");
});
