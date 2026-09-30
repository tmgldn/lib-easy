/**
 * Semver helpers for the release flow, absorbing pub-time: parse, compare and
 * bump versions, including the first-release and prerelease special cases.
 */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  suffix?: string;
}

export const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*))?$/;

/** The version a never-published package starts from (pub-time's `0.0.0-new`). */
export const NEW_VERSION: Version = { major: 0, minor: 0, patch: 0, suffix: "new" };

export function parseVersion(version: string): Version | null {
  const match = SEMVER_PATTERN.exec(version.trim());
  if (match === null) {
    return null;
  }
  return {
    major: Number.parseInt(match[1] ?? "0", 10),
    minor: Number.parseInt(match[2] ?? "0", 10),
    patch: Number.parseInt(match[3] ?? "0", 10),
    ...(match[4] === undefined ? {} : { suffix: match[4] }),
  };
}

export function versionToString(version: Version): string {
  return `${version.major}.${version.minor}.${version.patch}${version.suffix === undefined ? "" : `-${version.suffix}`}`;
}

/** True when `first` sorts strictly before `second`. */
export function isFirstBefore(first: Version, second: Version): boolean {
  if (first.major !== second.major) {
    return first.major < second.major;
  }
  if (first.minor !== second.minor) {
    return first.minor < second.minor;
  }
  if (first.patch !== second.patch) {
    return first.patch < second.patch;
  }
  return Boolean(first.suffix !== undefined && second.suffix === undefined);
}

export type SemverIncrement = "major" | "minor" | "patch";

/**
 * The next version for an increment, with pub-time's special cases: anything
 * below 0.1.0 (including never-published) becomes 0.1.0, and a 1.0.0-x
 * prerelease is finalized to 1.0.0.
 */
export function nextVersion(prev: Version, increment: SemverIncrement): Version {
  if (prev.major >= 1 && isFirstBefore(prev, { major: prev.major, minor: 0, patch: 0 })) {
    return { major: prev.major, minor: 0, patch: 0 };
  }
  if (isFirstBefore(prev, { major: 0, minor: 1, patch: 0 })) {
    return { major: 0, minor: 1, patch: 0 };
  }
  if (increment === "major") {
    return { major: prev.major + 1, minor: 0, patch: 0 };
  }
  if (increment === "minor") {
    return { major: prev.major, minor: prev.minor + 1, patch: 0 };
  }
  return { major: prev.major, minor: prev.minor, patch: prev.patch + 1 };
}
