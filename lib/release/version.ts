/**
 * Semver helpers for the release flow, absorbing pub-time: parse, compare and
 * bump versions, including the first-release and preRelease special cases.
 * PreReleases follow the `alpha.#`/`beta.#`/`rc.#` scheme: any change while on
 * a channel bumps the number, and versions compare as
 * `[major, minor, patch, channel, number]` with alpha < beta < rc < final.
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

export type PreReleaseChannel = "alpha" | "beta" | "rc";

export interface PreRelease {
  channel: PreReleaseChannel;
  number: number;
}

/** Where each preRelease channel sorts relative to the others. */
const CHANNEL_RANK: Record<PreReleaseChannel, number> = { alpha: 1, beta: 2, rc: 3 };

/** Where a final (no suffix) version sorts: after every preRelease channel. */
const FINAL_CHANNEL = 99_999;

const PRERELEASE_PATTERN = /^(alpha|beta|rc)\.(\d+)$/;

/** The `-alpha.#`, `-beta.#` or `-rc.#` suffix of a version, when it carries one. */
export function preReleaseOf(version: Version): PreRelease | null {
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

/**
 * Orders two versions by `[major, minor, patch, channel, number]`, so
 * `5.4.3-alpha.9` < `5.4.3-beta.0` < `5.4.3-rc.0` < `5.4.3`. A suffix outside
 * the preRelease scheme sorts below the alpha channel.
 */
export function compareVersions(first: Version, second: Version): number {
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

/** True when `first` sorts strictly before `second`. */
export function isFirstBefore(first: Version, second: Version): boolean {
  return compareVersions(first, second) < 0;
}

/**
 * Whether a version the developer wrote into package.json replaces the one
 * conventional commits computed: anything ahead of the computed next version,
 * plus the same base triple carrying a preRelease the developer asked for
 * (the only way into the alpha/beta/rc channels of the version being cut).
 */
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

/**
 * The next version for an increment, with pub-time's special cases: anything
 * below 0.1.0 (including never-published) becomes 0.1.0, and a 1.0.0-x
 * preRelease outside the channel scheme is finalised to 1.0.0. While on an
 * alpha/beta/rc channel, any change — breaking included — bumps the channel
 * number instead; leaving the channel is the developer's call, through the
 * package.json version.
 */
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
