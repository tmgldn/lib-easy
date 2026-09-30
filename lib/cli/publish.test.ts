import { strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { createFixture } from "../fixture/fixture.ts";
import { initProject, linkSelfInto } from "../init/init.ts";

async function chdiredRun(command: () => Promise<number>, root: string): Promise<number> {
  const previous = process.cwd();
  process.chdir(root);
  try {
    return await command();
  } finally {
    process.chdir(previous);
  }
}

describe("publish flow", () => {
  test("dry-run refuses to proceed when check fails", async () => {
    const fixture = await createFixture("lib-easy-publish-");
    try {
      await linkSelfInto(fixture.root);
      await initProject(fixture.root, { name: "publish-demo", libEasyVersion: "0.0.1" });
      await fixture.write("cli/stray.test.ts", 'import { test } from "node:test";\n');
      const { runCommand } = await import("./publish.ts");
      const code = await chdiredRun(() => runCommand(["--dry-run"]), fixture.root);
      strictEqual(code, 1);
    } finally {
      await fixture.remove();
    }
  });

  test("dry-run proceeds when check passes", async () => {
    const fixture = await createFixture("lib-easy-publish-");
    try {
      await linkSelfInto(fixture.root);
      await initProject(fixture.root, { name: "publish-demo", libEasyVersion: "0.0.1" });
      const { runCommand } = await import("./publish.ts");
      const code = await chdiredRun(() => runCommand(["--dry-run"]), fixture.root);
      strictEqual(code, 0);
    } finally {
      await fixture.remove();
    }
  });
});
