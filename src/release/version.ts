export interface Version {
  major: number;
  minor: number;
  patch: number;
  suffix?: string;
}

const SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*))*))?$/;

export const NEW_VERSION: Version = { major: 0, minor: 0, patch: 0, suffix: "new" };

type PreReleaseChannel = "alpha" | "beta" | "rc";

interface PreRelease {
  channel: PreReleaseChannel;
  number: number;
}

const CHANNEL_RANK: Record<PreReleaseChannel, number> = { alpha: 1, beta: 2, rc: 3 };

const FINAL_CHANNEL = 99_999;

const PRERELEASE_PATTERN = /^(alpha|beta|rc)\.(\d+)$/;

function preReleaseOf(version: Version): PreRelease | null {
  if (version.suffix === undefined) {
    return null;
  }
  const match = PRERELEASE_PATTERN.exec(version.suffix);
  if (match === null) {
    return null;
  }
  return {
    channel: match[1] as PreReleaseChannel,
    number: Number.parseInt(match[2] ?? "0", 10),
  };
}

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

function compareVersions(first: Version, second: Version): number {
  if (first.major !== second.major) {
    return Math.sign(first.major - second.major);
  }
  if (first.minor !== second.minor) {
    return Math.sign(first.minor - second.minor);
  }
  if (first.patch !== second.patch) {
    return Math.sign(first.patch - second.patch);
  }
  const firstChannel = channelRank(first);
  const secondChannel = channelRank(second);
  if (firstChannel !== secondChannel) {
    return Math.sign(firstChannel - secondChannel);
  }
  const firstNumber = preReleaseOf(first)?.number ?? 0;
  const secondNumber = preReleaseOf(second)?.number ?? 0;
  return Math.sign(firstNumber - secondNumber);
}

function channelRank(version: Version): number {
  const pre = preReleaseOf(version);
  if (pre !== null) {
    return CHANNEL_RANK[pre.channel];
  }
  return version.suffix === undefined ? FINAL_CHANNEL : 0;
}

export function isFirstBefore(first: Version, second: Version): boolean {
  return compareVersions(first, second) < 0;
}

export function overridesComputed(declared: Version, computed: Version): boolean {
  if (compareVersions(declared, computed) > 0) {
    return true;
  }
  const sameTriple =
    declared.major === computed.major &&
    declared.minor === computed.minor &&
    declared.patch === computed.patch;
  return sameTriple && preReleaseOf(declared) !== null && preReleaseOf(computed) === null;
}

export type SemverIncrement = "major" | "minor" | "patch";

export function nextVersion(prev: Version, increment: SemverIncrement): Version {
  const pre = preReleaseOf(prev);
  if (pre !== null) {
    return {
      major: prev.major,
      minor: prev.minor,
      patch: prev.patch,
      suffix: `${pre.channel}.${pre.number + 1}`,
    };
  }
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
