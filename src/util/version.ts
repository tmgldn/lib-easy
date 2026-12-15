export type Version =
  | [major: number, minor: number, patch: number]
  | [major: number, minor: number, patch: number, channel: 0 | 1 | 2 | 3, subVersion: number];

const VERSION_REGEX = /^(\d+)\.(\d+)\.(\d+)(?:-(canary|alpha|beta|rc)\.(\d+))?$/;

const CHANNEL_MAP = ["canary", "alpha", "beta", "rc"] as const;

export const strToVersion = (str: string): Version | null => {
  const data = str.match(VERSION_REGEX);
  if (data) {
    const [_, major_, minor_, patch_, channel, subVersion_] = data as [
      string,
      string,
      string,
      string,
      "canary" | "alpha" | "beta" | "rc" | undefined,
      string,
    ];
    const major = Number.parseInt(major_, 10);
    const minor = Number.parseInt(minor_, 10);
    const patch = Number.parseInt(patch_, 10);
    const subVersion = Number.parseInt(subVersion_, 10);

    if (channel) {
      return [
        major,
        minor,
        patch,
        CHANNEL_MAP.indexOf(channel) as Exclude<Version[3], undefined>,
        subVersion,
      ];
    }
    return [major, minor, patch];
  }
  return null;
};

/** 0 if a = b, 1 if a > b, -1 if a < b */
export const compareVersions = (a: Version, b: Version): number => {
  const value =
    a[0] - b[0] ||
    a[1] - b[1] ||
    a[2] - b[2] ||
    (a[3] || Number.MAX_SAFE_INTEGER) - (b[3] || Number.MAX_SAFE_INTEGER) ||
    (a[4] || 0) - (b[4] || 0);
  if (value > 1) {
    return 1;
  }
  if (value < -1) {
    return -1;
  }
  return value;
};

const SHORT_VERSION_LENGTH = 3;
export const versionToStr = (v: Version): string =>
  v.length === SHORT_VERSION_LENGTH
    ? v.join(".")
    : `${v.slice(0, SHORT_VERSION_LENGTH).join(".")}-${CHANNEL_MAP[v[3]]}.${v[4]}`;

export const getNextVersion = (prev: Version, change: "major" | "minor" | "patch"): Version => {
  if (prev.length === SHORT_VERSION_LENGTH) {
    if (change === "major") {
      // 0.x.y: breaking changes bump minor instead, per semver convention
      return prev[0] === 0 ? [0, prev[1] + 1, 0] : [prev[0] + 1, 0, 0];
    }
    if (change === "minor") {
      return [prev[0], prev[1] + 1, 0];
    }
    return [prev[0], prev[1], prev[2] + 1];
  }
  return [prev[0], prev[1], prev[2], prev[3], prev[4] + 1];
};
