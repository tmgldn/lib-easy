import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path/posix";
import { build } from "../build/build.ts";
import { runChecks } from "../prePush/prePush.ts";
import { sanityChecks } from "../sanityChecks/sanityChecks.ts";
import { BADGE_CONFIG_PATH } from "../util/badges.ts";
import { installedMajor, RECORD_KEY, setRecord } from "../util/contract.ts";
import { ExpectedError } from "../util/error.ts";
import { exec, readExec, stdoutExec } from "../util/exec.ts";
import { writeFileAtomic } from "../util/fs.ts";
import {
  migrateNodeEngine,
  migrateScriptValue,
  migrateSourceText,
  migrateStockIndexText,
} from "../util/migrate.ts";
import { readPkgJson, writePkgJson } from "../util/pkgJson.ts";
import { generateReadme, readGeneratedReadme } from "../util/readme.ts";
import { libEasyRoot, version as libEasyVersion } from "../util/self.ts";
import { strToVersion } from "../util/version.ts";

/** Pure: smallest stable (non-prerelease) major greater than `current` in an npm versions list. */
export function pickNextMajor(versions: string[], current: number): number | null {
  const majors = new Set<number>();
  for (const v of versions) {
    const parsed = strToVersion(v);
    // stable versions parse to exactly [major, minor, patch]; prereleases carry extra components
    if (parsed !== null && parsed.length === 3 && parsed[0] > current) {
      majors.add(parsed[0]);
    }
  }
  return majors.size === 0 ? null : Math.min(...majors);
}

/**
 * This version's one-step migration (major 0 -> 1): migrate stock README source and
 * JSDoc, materialise the project-owned badge config without overwriting an existing
 * one, update the exact stock Node engine, drop the duplicate non-standard "licence"
 * key, and rewrite pre-v1 hook command invocations in package.json scripts.
 * Returns the changed file paths. Future majors replace this with their own step.
 */
export async function migrateStep(): Promise<string[]> {
  const changed: string[] = [];
  if (existsSync("docs/SOURCE.md")) {
    const source = await readFile("docs/SOURCE.md", "utf8");
    const migrated = migrateSourceText(source);
    if (migrated.migrated) {
      await writeFileAtomic("docs/SOURCE.md", migrated.text);
      changed.push("docs/SOURCE.md");
    }
    if (!existsSync(BADGE_CONFIG_PATH)) {
      const templatePath = join(libEasyRoot(), "template", `${BADGE_CONFIG_PATH}.template`);
      await writeFileAtomic(BADGE_CONFIG_PATH, await readFile(templatePath, "utf8"));
      changed.push(BADGE_CONFIG_PATH);
    }
  }
  const pkgJson = await readPkgJson();
  if (pkgJson !== null) {
    let pkgChanged = false;
    if ("licence" in pkgJson) {
      delete pkgJson.licence;
      pkgChanged = true;
    }
    if (migrateNodeEngine(pkgJson)) {
      pkgChanged = true;
    }
    const scripts = pkgJson.scripts;
    if (typeof scripts === "object" && scripts !== null && !Array.isArray(scripts)) {
      for (const [name, value] of Object.entries(scripts)) {
        if (typeof value === "string") {
          const migrated = migrateScriptValue(value);
          if (migrated !== value) {
            (scripts as Record<string, unknown>)[name] = migrated;
            pkgChanged = true;
          }
        }
      }
    }
    if (pkgChanged) {
      await writePkgJson(pkgJson);
      if (!changed.includes("package.json")) {
        changed.push("package.json");
      }
    }
    if (existsSync("src/index.ts")) {
      const source = await readFile("src/index.ts", "utf8");
      const migrated = migrateStockIndexText(source, pkgJson);
      if (migrated.migrated) {
        await writeFileAtomic("src/index.ts", migrated.text);
        changed.push("src/index.ts");
      }
    }
  }
  return changed;
}

/** Regenerate lib-easy-owned output during the upgrade so it is committed in the same step. */
async function generateReadmeForUpgrade(changedFiles: string[]): Promise<void> {
  if (!existsSync("docs/SOURCE.md")) {
    return;
  }
  try {
    await readGeneratedReadme();
  } catch {
    console.log("README.md is not lib-easy generated; skipping README and badge migration");
    return;
  }
  // Package size is measured from the current build, not stale or missing dist output.
  await build();
  if (await generateReadme()) {
    changedFiles.push("README.md");
    if (existsSync("docs/badges")) {
      changedFiles.push("docs/badges");
    }
  }
}

/** Commit one upgrade step: the migrated files plus the npm install effects. */
export async function commitUpgradeStep(changedFiles: string[], major: number): Promise<void> {
  const paths = [...new Set([...changedFiles, "package.json", "package-lock.json"])].filter(
    (path) => existsSync(path),
  );
  await exec("git", ["add", ...paths]);
  const staged = await readExec("git", ["diff", "--cached", "--quiet"]);
  if (staged.exitCode === 1) {
    await exec("git", ["commit", "-m", `chore: upgrade lib-easy to v${major}`]);
  }
}

async function npmInstallVersion(version: string): Promise<void> {
  // Install the exact code performing this migration; major-only specs select the next major.
  await exec("npm", [
    "install",
    "--save-dev",
    "--save-exact",
    `lib-easy@${version}`,
    "--no-offline",
  ]);
}

async function npmInstallMajor(major: number): Promise<void> {
  await npmInstallVersion(String(major));
}

async function listVersions(): Promise<string[]> {
  const result = await stdoutExec("npm", [
    "view",
    "lib-easy",
    "versions",
    "--json",
    "--no-offline",
  ]);
  if (result.exitCode !== 0) {
    throw new ExpectedError("could not list lib-easy versions from npm (network required)");
  }
  try {
    const parsed: unknown = JSON.parse(result.stdout);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    throw new ExpectedError("could not parse the npm versions output");
  }
}

/** Spawn the currently-installed lib-easy's `upgrade` and resolve with its exit code. */
async function spawnChildUpgrade(): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", ["exec", "--offline", "--", "lib-easy", "upgrade"], {
      stdio: "inherit",
      env: { ...process.env, LIB_EASY_UPGRADE_CHILD: "1" },
    });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

const UPGRADE_WATCH_FILES: readonly string[] = [
  "package.json",
  "package-lock.json",
  "docs/SOURCE.md",
  BADGE_CONFIG_PATH,
  "README.md",
  "src/index.ts",
];
const UPGRADE_WATCH_DIRECTORIES: readonly string[] = ["docs/badges/"];

async function assertUpgradeTreeClean(): Promise<void> {
  const status = await stdoutExec("git", ["status", "--porcelain"]);
  const dirty = status.stdout.split("\n").some((line) => {
    if (line.trim() === "") {
      return false;
    }
    const path = (line.slice(3).split(" -> ").pop() ?? "").trim();
    return (
      UPGRADE_WATCH_FILES.includes(path) ||
      UPGRADE_WATCH_DIRECTORIES.some((directory) => path.startsWith(directory))
    );
  });
  if (dirty) {
    const watched = [...UPGRADE_WATCH_FILES, ...UPGRADE_WATCH_DIRECTORIES].join(", ");
    throw new ExpectedError(
      `commit or stash changes to ${watched} before upgrading; then run \`npx lib-easy@${installedMajor()} upgrade\` from a clean tree`,
    );
  }
}

async function recordMajor(): Promise<number> {
  const pkgJson = await readPkgJson();
  const record = pkgJson?.[RECORD_KEY];
  // Current templates always write the record, so its absence identifies a legacy project.
  return typeof record === "number" ? record : 0;
}

/**
 * Recursively upgrade the project one major at a time. Each major's own code carries its
 * own one-step migration; after migrating and committing, the next major is installed from
 * npm and its `upgrade` is spawned, until no newer major exists. The root process (the one
 * the user invoked) runs the full check suite once the chain completes; check failures are
 * reported but do not fail the upgrade.
 */
export async function upgrade(): Promise<void> {
  const isChild = process.env.LIB_EASY_UPGRADE_CHILD === "1";
  const installed = installedMajor();
  let record = await recordMajor();

  if (record > installed) {
    throw new ExpectedError(
      `libEasySource (${record}) is newer than the installed lib-easy major (${installed}).` +
        "\nInstall a newer lib-easy, or restore the record.",
    );
  }
  // Only the root guards the tree: children inherit dirt from the chain's own npm installs.
  if (!isChild) {
    await assertUpgradeTreeClean();
  }

  if (record < installed - 1) {
    // The installed code is 2+ majors ahead of the record: step down to the next needed
    // major and delegate, so each major's own migration logic runs in order.
    const target = record + 1;
    console.log(
      `lib-easy upgrade: installing major ${target} to migrate ${record} -> ${target}...`,
    );
    await npmInstallMajor(target);
    const code = await spawnChildUpgrade();
    if (code !== 0) {
      throw new ExpectedError(`upgrade chain failed at major ${target}`);
    }
  } else {
    if (record === installed - 1) {
      console.log(`lib-easy upgrade: migrating project ${record} -> ${installed}...`);
      // Bootstrap clean npx upgrades and align manifests with the exact migrating code.
      await npmInstallVersion(libEasyVersion());
      const changedFiles = await migrateStep();
      await setRecord(installed);
      await sanityChecks();
      await generateReadmeForUpgrade(changedFiles);
      await commitUpgradeStep(changedFiles, installed);
      record = installed;
    } else if (!isChild) {
      // Already current: preserve the usual re-assertion, but only after the clean-tree guard.
      await sanityChecks();
    }
    const next = pickNextMajor(await listVersions(), installed);
    if (next !== null) {
      console.log(`lib-easy upgrade: installing major ${next}...`);
      await npmInstallMajor(next);
      const code = await spawnChildUpgrade();
      if (code !== 0) {
        throw new ExpectedError(`upgrade chain failed at major ${next}`);
      }
    } else {
      console.log(`lib-easy upgrade: already up to date at major ${installed}.`);
    }
  }

  if (!isChild) {
    console.log("lib-easy upgrade: chain complete; running the full check suite...");
    try {
      await runChecks();
      console.log("lib-easy upgrade: all checks passed.");
    } catch {
      console.error(
        "lib-easy upgrade: upgrade complete, but the check suite failed — fix before pushing.",
      );
    }
  }
}
