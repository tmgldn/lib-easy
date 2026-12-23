import { readFile } from "node:fs/promises";
import { ExpectedError } from "./error.ts";
import { LEGACY_SOURCE_REGEX } from "./migrate.ts";
import { readPkgJson, writePkgJson } from "./pkgJson.ts";
import { version } from "./self.ts";
import { strToVersion } from "./version.ts";

/** package.json key recording the lib-easy major this project's source was last upgraded for. */
export const RECORD_KEY = "libEasySource";

/** The major version of the running lib-easy. */
export function installedMajor(): number {
  return strToVersion(version())?.[0] ?? 0;
}

async function legacyMarkersPresent(): Promise<boolean> {
  try {
    return LEGACY_SOURCE_REGEX.test(await readFile("docs/SOURCE.md", "utf8"));
  } catch {
    return false;
  }
}

function upgradeMessage(recordMajor: number, installed: number): string {
  const gap = installed - recordMajor;
  const command = `npx lib-easy@${installed} upgrade`;
  if (gap <= 1) {
    return (
      `This project was last upgraded for lib-easy major ${recordMajor}; the installed lib-easy is major ${installed}.` +
      `\nRun \`${command}\` from a clean tree to migrate (it steps through each major, committing as it goes).`
    );
  }
  return (
    `This project is ${gap} majors behind the installed lib-easy (record ${recordMajor}, installed ${installed}).` +
    `\nlib-easy upgrades one major at a time: run \`${command}\` from a clean tree and it will install each` +
    " intermediate major, migrate and commit, then continue."
  );
}

/**
 * Pure contract decision. Returns a refusal message, or null when the project may proceed.
 * A missing record means major 0: current templates always write the record, so its absence
 * identifies a project that needs migration. Legacy markers are still cross-checked when a
 * record claims to be current. The record is written by the boilerplate and by upgrades.
 */
export function contractRefusal(
  record: number | null,
  installed: number,
  legacy: boolean,
): string | null {
  const effective = record ?? 0;
  if (effective > installed) {
    return (
      `libEasySource (${effective}) is newer than the installed lib-easy major (${installed}).` +
      "\nInstall a newer lib-easy, or restore the record."
    );
  }
  if (effective === installed) {
    return legacy
      ? `libEasySource claims major ${installed} but docs/SOURCE.md still uses the legacy placeholder syntax.` +
          `\nRun \`npx lib-easy@${installed} upgrade\` from a clean tree to migrate.`
      : null;
  }
  return upgradeMessage(effective, installed);
}

/**
 * Enforce the upgrade contract before any command runs: a project may be at most one
 * major behind the installed lib-easy. `upgrade` (and bare/help invocations, handled by
 * the caller or allowlisted here) must be able to run to perform the migration.
 */
export async function enforceContract(command: string): Promise<void> {
  if (command === "" || command === "upgrade") {
    return;
  }
  const pkgJson = await readPkgJson();
  const record = pkgJson?.[RECORD_KEY];
  const refusal = contractRefusal(
    typeof record === "number" ? record : null,
    installedMajor(),
    await legacyMarkersPresent(),
  );
  if (refusal !== null) {
    throw new ExpectedError(refusal);
  }
}

/** Record the given major as the project's current libEasySource. Returns whether it changed. */
export async function setRecord(major: number): Promise<boolean> {
  const pkgJson = (await readPkgJson()) ?? {};
  const recorded: Record<string, unknown> = {};
  let inserted = false;
  for (const [key, value] of Object.entries(pkgJson)) {
    if (key === RECORD_KEY) continue;
    // Match the stock template: metadata, then the record, then scripts and dependencies.
    if (!inserted && (key === "scripts" || key === "devDependencies")) {
      recorded[RECORD_KEY] = major;
      inserted = true;
    }
    recorded[key] = value;
  }
  if (!inserted) recorded[RECORD_KEY] = major;
  return writePkgJson(recorded);
}
