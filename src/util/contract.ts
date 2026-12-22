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
  if (gap <= 1) {
    return (
      `This project was last upgraded for lib-easy major ${recordMajor}; the installed lib-easy is major ${installed}.` +
      "\nRun `lib-easy upgrade` to migrate (it steps through each major, committing as it goes)."
    );
  }
  return (
    `This project is ${gap} majors behind the installed lib-easy (record ${recordMajor}, installed ${installed}).` +
    "\nlib-easy upgrades one major at a time: run `lib-easy upgrade` and it will install each" +
    " intermediate major, migrate and commit, then continue."
  );
}

/**
 * Pure contract decision. Returns a refusal message, or null when the project may proceed.
 * A missing record baselines to major 0 when legacy delimiters are present (the pre-contract
 * era), otherwise to the installed major. The record is never written here: it is written by
 * the boilerplate (new projects) and by `lib-easy upgrade` (migrations).
 */
export function contractRefusal(
  record: number | null,
  installed: number,
  legacy: boolean,
): string | null {
  const effective = record ?? (legacy ? 0 : installed);
  if (effective > installed) {
    return (
      `libEasySource (${effective}) is newer than the installed lib-easy major (${installed}).` +
      "\nInstall a newer lib-easy, or restore the record."
    );
  }
  if (effective === installed) {
    return legacy
      ? `libEasySource claims major ${installed} but docs/SOURCE.md still uses the legacy placeholder syntax.` +
          "\nRun `lib-easy upgrade` to migrate."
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
  pkgJson[RECORD_KEY] = major;
  return writePkgJson(pkgJson);
}
