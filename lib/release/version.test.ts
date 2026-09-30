import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import {
  isFirstBefore,
  NEW_VERSION,
  nextVersion,
  parseVersion,
  versionToString,
} from "./version.ts";

describe("parseVersion", () => {
  test("parses plain versions", () => {
    deepStrictEqual(parseVersion("1.2.3"), { major: 1, minor: 2, patch: 3 });
  });

  test("parses prerelease suffixes", () => {
    deepStrictEqual(parseVersion("1.0.0-beta.1"), {
      major: 1,
      minor: 0,
      patch: 0,
      suffix: "beta.1",
    });
  });

  test("rejects invalid versions", () => {
    strictEqual(parseVersion("1.2"), null);
    strictEqual(parseVersion("v1.2.3"), null);
    strictEqual(parseVersion("01.2.3"), null);
    strictEqual(parseVersion(""), null);
  });
});

describe("versionToString", () => {
  test("round-trips parseable versions", () => {
    strictEqual(versionToString({ major: 1, minor: 2, patch: 3 }), "1.2.3");
    strictEqual(versionToString({ major: 1, minor: 0, patch: 0, suffix: "beta" }), "1.0.0-beta");
  });
});

describe("isFirstBefore", () => {
  test("compares major, then minor, then patch", () => {
    strictEqual(
      isFirstBefore({ major: 1, minor: 9, patch: 9 }, { major: 2, minor: 0, patch: 0 }),
      true,
    );
    strictEqual(
      isFirstBefore({ major: 1, minor: 2, patch: 0 }, { major: 1, minor: 3, patch: 0 }),
      true,
    );
    strictEqual(
      isFirstBefore({ major: 1, minor: 2, patch: 3 }, { major: 1, minor: 2, patch: 4 }),
      true,
    );
    strictEqual(
      isFirstBefore({ major: 1, minor: 2, patch: 4 }, { major: 1, minor: 2, patch: 3 }),
      false,
    );
    strictEqual(
      isFirstBefore({ major: 1, minor: 2, patch: 3 }, { major: 1, minor: 2, patch: 3 }),
      false,
    );
  });

  test("a prerelease sorts before its release", () => {
    strictEqual(
      isFirstBefore(
        { major: 1, minor: 0, patch: 0, suffix: "beta" },
        { major: 1, minor: 0, patch: 0 },
      ),
      true,
    );
  });
});

describe("nextVersion", () => {
  test("increments by the classified level", () => {
    deepStrictEqual(nextVersion({ major: 1, minor: 2, patch: 3 }, "major"), {
      major: 2,
      minor: 0,
      patch: 0,
    });
    deepStrictEqual(nextVersion({ major: 1, minor: 2, patch: 3 }, "minor"), {
      major: 1,
      minor: 3,
      patch: 0,
    });
    deepStrictEqual(nextVersion({ major: 1, minor: 2, patch: 3 }, "patch"), {
      major: 1,
      minor: 2,
      patch: 4,
    });
  });

  test("anything below 0.1.0 (including never published) becomes 0.1.0", () => {
    deepStrictEqual(nextVersion(NEW_VERSION, "patch"), { major: 0, minor: 1, patch: 0 });
    deepStrictEqual(nextVersion({ major: 0, minor: 0, patch: 3 }, "major"), {
      major: 0,
      minor: 1,
      patch: 0,
    });
    deepStrictEqual(nextVersion({ major: 0, minor: 1, patch: 0, suffix: "beta" }, "patch"), {
      major: 0,
      minor: 1,
      patch: 0,
    });
  });

  test("a 1.0.0-x prerelease is finalized", () => {
    deepStrictEqual(nextVersion({ major: 1, minor: 0, patch: 0, suffix: "rc.1" }, "minor"), {
      major: 1,
      minor: 0,
      patch: 0,
    });
  });
});
