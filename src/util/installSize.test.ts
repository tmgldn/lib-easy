import { deepStrictEqual, throws } from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { dirSize, formatSize, parseUnpackedSize, productionDeps } from "./installSize.ts";

test("parseUnpackedSize parses npm view output shapes", () => {
  deepStrictEqual(parseUnpackedSize("[\n  120779\n]\n"), 120779);
  deepStrictEqual(parseUnpackedSize("120779"), 120779);
  deepStrictEqual(parseUnpackedSize(""), null);
  deepStrictEqual(parseUnpackedSize("   "), null);
  deepStrictEqual(parseUnpackedSize("{}"), null);
  deepStrictEqual(parseUnpackedSize("null"), null);
  deepStrictEqual(parseUnpackedSize("not json"), null);
  deepStrictEqual(parseUnpackedSize("[-1]"), null);
});

test("productionDeps filters the lockfile to the installed production closure", () => {
  const dir = mkdtempSync(join(tmpdir(), "le-deps-"));
  const previous = process.cwd();
  try {
    mkdirSync(join(dir, "node_modules/installed-optional"), { recursive: true });
    process.chdir(dir);
    const lockfile = {
      packages: {
        "": { version: "1.0.0" },
        "node_modules/prod": { version: "1.2.3" },
        "node_modules/@scope/scoped": { version: "4.5.6" },
        "node_modules/prod/node_modules/nested": { version: "7.8.9" },
        "node_modules/dev-only": { version: "1.0.0", dev: true },
        "node_modules/linked": { link: true },
        "node_modules/installed-optional": { version: "2.0.0", optional: true },
        "node_modules/missing-optional": { version: "3.0.0", optional: true },
      },
    };
    deepStrictEqual(productionDeps(lockfile), [
      { name: "prod", version: "1.2.3", path: "node_modules/prod" },
      { name: "@scope/scoped", version: "4.5.6", path: "node_modules/@scope/scoped" },
      { name: "nested", version: "7.8.9", path: "node_modules/prod/node_modules/nested" },
      {
        name: "installed-optional",
        version: "2.0.0",
        path: "node_modules/installed-optional",
      },
    ]);
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("productionDeps throws on malformed lockfiles and entries", () => {
  const isExpectedError = (error: unknown) =>
    typeof error === "object" && error !== null && error.constructor.name === "ExpectedError";
  throws(() => productionDeps({}), isExpectedError);
  throws(() => productionDeps({ packages: [] }), isExpectedError);
  throws(() => productionDeps({ packages: { "node_modules/broken": {} } }), isExpectedError);
});

test("dirSize sums files, excluding nested node_modules and symlinks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "le-dirsize-"));
  try {
    writeFileSync(join(dir, "a.txt"), "aaaa");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub/b.txt"), "bb");
    mkdirSync(join(dir, "node_modules/dep"), { recursive: true });
    writeFileSync(join(dir, "node_modules/dep/c.txt"), "ccccc");
    symlinkSync(join(dir, "a.txt"), join(dir, "link.txt"));
    deepStrictEqual(await dirSize(dir), 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("formatSize formats byte counts for the size badge", () => {
  deepStrictEqual(formatSize(987), "987B");
  deepStrictEqual(formatSize(999), "999B");
  deepStrictEqual(formatSize(1000), "1kB");
  deepStrictEqual(formatSize(1500), "1.5kB");
  deepStrictEqual(formatSize(23114), "23.1kB");
  deepStrictEqual(formatSize(1_000_000), "1MB");
  deepStrictEqual(formatSize(1_500_000), "1.5MB");
});
