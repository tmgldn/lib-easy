import { deepStrictEqual, match } from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { BADGE_CONFIG_PATH } from "../util/badges.ts";
import { migrateStep, pickNextMajor } from "./upgrade.ts";

function fixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "le-upgrade-"));
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
}

async function inFixture(dir: string, fn: () => Promise<void>): Promise<void> {
  const previous = process.cwd();
  try {
    process.chdir(dir);
    await fn();
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
}

test("pickNextMajor returns the smallest stable major greater than current", () => {
  deepStrictEqual(pickNextMajor(["0.7.1", "1.0.0", "1.2.3", "2.0.0", "2.1.0", "3.0.0"], 1), 2);
  deepStrictEqual(pickNextMajor(["1.0.0", "2.0.0", "3.0.0"], 0), 1);
});

test("pickNextMajor ignores prereleases and majors not greater than current", () => {
  deepStrictEqual(pickNextMajor(["1.0.0", "2.0.0-beta.1", "2.0.0-canary.3", "1.5.0"], 1), null);
  deepStrictEqual(pickNextMajor(["2.0.0-rc.1", "3.0.0"], 1), 3);
});

test("pickNextMajor returns null when no newer major exists", () => {
  deepStrictEqual(pickNextMajor([], 1), null);
  deepStrictEqual(pickNextMajor(["0.7.1", "1.0.0"], 1), null);
});

test("migrateStep materialises the standard project-owned badge config", async () => {
  const dir = fixture({ "docs/SOURCE.md": "XZX_BADGE_NPM_ZXZ\n" });
  await inFixture(dir, async () => {
    const changed = await migrateStep();
    deepStrictEqual(changed.includes("docs/SOURCE.md"), true);
    deepStrictEqual(changed.includes(BADGE_CONFIG_PATH), true);
    const config = readFileSync(BADGE_CONFIG_PATH, "utf8");
    match(config, /from "lib-easy\/helpers"/);
    match(config, /export default \{/);
    deepStrictEqual(await migrateStep(), []);
  });
});

test("migrateStep never overwrites an existing project badge config", async () => {
  const custom = "export default { npm: () => 'custom' };\n";
  const dir = fixture({
    "docs/SOURCE.md": "DYN_BADGE_NPM_DYN\n",
    [BADGE_CONFIG_PATH]: custom,
  });
  await inFixture(dir, async () => {
    deepStrictEqual(await migrateStep(), []);
    deepStrictEqual(readFileSync(BADGE_CONFIG_PATH, "utf8"), custom);
  });
});

test("migrateStep upgrades exact stock package and JSDoc content", async () => {
  const oldLine = " * You @license CC-BY-4.0 fixture from Tom <tom@example.com>.";
  const dir = fixture({
    "package.json": JSON.stringify({
      name: "fixture",
      author: { name: "Tom", email: "tom@example.com" },
      license: "CC BY 4.0",
      licence: "CC BY 4.0",
      engines: { node: "^20.11.0 || >=21.2.0" },
      scripts: { prepublishOnly: "le prePublish" },
    }),
    "src/index.ts": `#!/usr/bin/env node\n/**!\n${oldLine}\n *\n * Custom prose.\n`,
    "docs/SOURCE.md": "XZX_BADGE_NPM_ZXZ\n",
  });
  await inFixture(dir, async () => {
    const changed = await migrateStep();
    deepStrictEqual(changed.includes("package.json"), true);
    deepStrictEqual(changed.includes("src/index.ts"), true);

    const pkgJson = JSON.parse(readFileSync("package.json", "utf8"));
    deepStrictEqual(pkgJson.engines.node, "^22.18.0 || >=23.6.0");
    deepStrictEqual(pkgJson.license, "CC BY 4.0");
    deepStrictEqual("licence" in pkgJson, false);
    deepStrictEqual(pkgJson.scripts.prepublishOnly, "le npm-hook prepublishOnly");

    const index = readFileSync("src/index.ts", "utf8");
    deepStrictEqual(index.includes(oldLine), false);
    match(index, /fixture @license CC-BY-4\.0 Tom <tom@example\.com>/);
    match(index, /Custom prose/);
    deepStrictEqual(await migrateStep(), []);
  });
});

test("migrateStep migrates package metadata without requiring docs/SOURCE.md", async () => {
  const dir = fixture({
    "package.json": JSON.stringify({
      name: "fixture",
      engines: { node: "^20.11.0 || >=21.2.0" },
      scripts: { prepublishOnly: "le prePublish" },
    }),
  });
  await inFixture(dir, async () => {
    const changed = await migrateStep();
    deepStrictEqual(changed.includes("package.json"), true);
    deepStrictEqual(changed.includes("docs/SOURCE.md"), false);
    deepStrictEqual(changed.includes(BADGE_CONFIG_PATH), false);
    const pkgJson = JSON.parse(readFileSync("package.json", "utf8"));
    deepStrictEqual(pkgJson.engines.node, "^22.18.0 || >=23.6.0");
    deepStrictEqual(pkgJson.scripts.prepublishOnly, "le npm-hook prepublishOnly");
    deepStrictEqual(await migrateStep(), []);
  });
});
