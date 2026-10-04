import { deepStrictEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import {
  compareVersions,
  isFirstBefore,
  nextVersion,
  overridesComputed,
  parseVersion,
  preReleaseOf,
  type Version,
  versionToString,
} from "./version.ts";

function parse(version: string): Version {
  const parsed = parseVersion(version);
  if (parsed === null) {
    throw new Error(`not a version: ${version}`);
  }
  return parsed;
}

test("preReleaseOf recognises the alpha, beta and rc channels", () => {
  deepStrictEqual(preReleaseOf(parse("5.4.3-alpha.1")), { channel: "alpha", number: 1 });
  deepStrictEqual(preReleaseOf(parse("5.4.3-beta.0")), { channel: "beta", number: 0 });
  deepStrictEqual(preReleaseOf(parse("5.4.3-rc.12")), { channel: "rc", number: 12 });
  equal(preReleaseOf(parse("5.4.3")), null);
  equal(preReleaseOf(parse("0.0.0-new")), null);
});

test("compareVersions orders [major, minor, patch, channel, number]", () => {
  equal(compareVersions(parse("5.4.3-alpha.9"), parse("5.4.3-beta.0")), -1);
  equal(compareVersions(parse("5.4.3-beta.0"), parse("5.4.3-rc.0")), -1);
  equal(compareVersions(parse("5.4.3-rc.99"), parse("5.4.3")), -1);
  equal(compareVersions(parse("5.4.3-alpha.1"), parse("5.4.3-alpha.2")), -1);
  equal(compareVersions(parse("5.4.3-beta.0"), parse("5.4.3-alpha.1")), 1);
  equal(compareVersions(parse("5.4.3"), parse("5.4.3-rc.1")), 1);
  equal(compareVersions(parse("5.4.3-alpha.1"), parse("5.4.3-alpha.1")), 0);
  equal(compareVersions(parse("5.4.3-alpha.1"), parse("5.4.4-alpha.1")), -1);
});

test("isFirstBefore agrees with compareVersions", () => {
  equal(isFirstBefore(parse("5.4.3-alpha.1"), parse("5.4.3-beta.0")), true);
  equal(isFirstBefore(parse("5.4.3"), parse("5.4.3-alpha.1")), false);
  equal(isFirstBefore(parse("5.4.2"), parse("5.4.3")), true);
});

test("nextVersion bumps the preRelease number for any change, breaking included", () => {
  equal(versionToString(nextVersion(parse("5.4.3-alpha.1"), "patch")), "5.4.3-alpha.2");
  equal(versionToString(nextVersion(parse("5.4.3-alpha.1"), "minor")), "5.4.3-alpha.2");
  equal(versionToString(nextVersion(parse("5.4.3-alpha.1"), "major")), "5.4.3-alpha.2");
  equal(versionToString(nextVersion(parse("5.4.3-beta.0"), "major")), "5.4.3-beta.1");
  equal(versionToString(nextVersion(parse("5.4.3-rc.4"), "patch")), "5.4.3-rc.5");
});

test("nextVersion keeps the pub-time special cases off the channels", () => {
  equal(versionToString(nextVersion(parse("0.0.0-new"), "patch")), "0.1.0");
  equal(versionToString(nextVersion(parse("0.1.0"), "minor")), "0.2.0");
  equal(versionToString(nextVersion(parse("1.2.3"), "patch")), "1.2.4");
  equal(versionToString(nextVersion(parse("1.2.3"), "major")), "2.0.0");
});

test("overridesComputed accepts exactly the package.json versions that win", () => {
  // ahead of the computed version: a later channel, number or triple
  equal(overridesComputed(parse("5.4.3-beta.0"), parse("5.4.3-alpha.2")), true);
  equal(overridesComputed(parse("5.4.3-alpha.3"), parse("5.4.3-alpha.2")), true);
  equal(overridesComputed(parse("5.4.3"), parse("5.4.3-rc.2")), true);
  equal(overridesComputed(parse("5.5.0-alpha.0"), parse("5.4.3")), true);
  // the developer asking for a preRelease of the version being cut
  equal(overridesComputed(parse("5.4.3-alpha.0"), parse("5.4.3")), true);
  // not ahead: the computed version wins
  equal(overridesComputed(parse("5.4.3-alpha.1"), parse("5.4.3-alpha.2")), false);
  equal(overridesComputed(parse("5.4.3-alpha.0"), parse("5.4.3-alpha.1")), false);
  equal(overridesComputed(parse("5.4.2"), parse("5.4.3")), false);
  equal(overridesComputed(parse("5.4.3-alpha.1"), parse("5.4.3-beta.0")), false);
  equal(overridesComputed(parse("5.4.3"), parse("5.4.3")), false);
});
