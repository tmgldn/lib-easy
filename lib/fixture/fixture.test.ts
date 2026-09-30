import { strictEqual } from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "./fixture.ts";

let fixture: Fixture | null = null;

async function fx(): Promise<Fixture> {
  if (fixture === null) {
    fixture = await createFixture();
  }
  return fixture;
}

after(async () => {
  await fixture?.remove();
});

describe("createFixture", () => {
  test("creates a disposable tree under os.tmpdir()", async () => {
    const current = await fx();
    strictEqual(existsSync(current.root), true);
  });

  test("write creates parents and content", async () => {
    const current = await fx();
    const path = await current.write("lib/nested/deep/file.txt", "hello");
    strictEqual(await readFile(path, "utf8"), "hello");
  });

  test("path joins under the root", async () => {
    const current = await fx();
    const absolute = current.path("a/b.txt");
    strictEqual(absolute.includes(current.root), true);
  });

  test("writeTree writes a whole template", async () => {
    const current = await fx();
    await current.writeTree({
      "package.json": "{}",
      "lib/util.ts": "export const x = 1;\n",
    });
    strictEqual(await readFile(current.path("package.json"), "utf8"), "{}");
    strictEqual(existsSync(current.path("lib/util.ts")), true);
  });

  test("remove deletes the tree", async () => {
    const second = await createFixture();
    await second.write("x.txt", "x");
    await second.remove();
    strictEqual(existsSync(second.root), false);
  });
});
