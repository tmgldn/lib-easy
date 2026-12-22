import { deepStrictEqual } from "node:assert/strict";
import { chmod, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path/posix";
import { test } from "node:test";
import { writeFileAtomic } from "./fs.ts";

test("writeFileAtomic writes, replaces read-only targets, and leaves no temp files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lib-easy-fs-test-"));
  try {
    const target = join(dir, "README.md");
    await writeFileAtomic(target, "first\n");
    deepStrictEqual(await readFile(target, "utf8"), "first\n");

    // rename(2) replaces the directory entry, so read-only targets are replaceable
    await chmod(target, 0o444);
    await writeFileAtomic(target, "second\n");
    deepStrictEqual(await readFile(target, "utf8"), "second\n");

    deepStrictEqual(
      (await readdir(dir)).filter((name) => name.endsWith(".tmp")),
      [],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
