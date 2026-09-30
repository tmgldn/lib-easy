import { strictEqual } from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { describe, test } from "node:test";
import { diagnose } from "../doctor/doctor.ts";
import { createFixture } from "../fixture/fixture.ts";
import { initProject, libEasyRoot, linkSelfInto } from "../init/init.ts";
import { compareVersions, pendingCodemods } from "./codemods.ts";

async function runningVersion(): Promise<string> {
  const manifest = await readFile(`${libEasyRoot()}/package.json`, "utf8");
  return (JSON.parse(manifest) as { version: string }).version;
}

describe("compareVersions", () => {
  test("orders versions correctly", () => {
    strictEqual(compareVersions("0.0.1", "0.1.0") < 0, true);
    strictEqual(compareVersions("0.1.0", "0.0.1") > 0, true);
    strictEqual(compareVersions("1.2.3", "1.2.3"), 0);
    strictEqual(compareVersions("2.0.0", "10.0.0") < 0, true);
  });
});

describe("pendingCodemods", () => {
  test("only reports codemods between the installed and running version", () => {
    strictEqual(pendingCodemods("0.0.0", "0.0.1").length, 1);
    strictEqual(pendingCodemods("0.0.1", "0.0.1").length, 0);
    strictEqual(pendingCodemods("0.0.1", "99.0.0").length, 0);
  });
});

describe("doctor migration report", () => {
  test("a fixture with an older fake version reports the pending migration", async () => {
    const fixture = await createFixture("lib-easy-upgrade-");
    try {
      await linkSelfInto(fixture.root);
      // An "older" lib-easy than the codemod version of 0.0.1.
      await fixture.write(
        "package.json",
        `${JSON.stringify(
          {
            name: "demo-lib",
            version: "0.1.0",
            type: "module",
            devDependencies: { "lib-easy": "^0.0.0" },
          },
          null,
          2,
        )}\n`,
      );
      await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
      const findings = await diagnose(fixture.root);
      const migration = findings.find((finding) => finding.name === "migrations");
      strictEqual(migration !== undefined, true);
      strictEqual(migration?.ok, true);
      strictEqual(migration?.message.includes("pending migration"), true);
      strictEqual(migration?.message.includes("lib-easy upgrade"), true);
    } finally {
      await fixture.remove();
    }
  });

  test("a current fixture has no pending migrations", async () => {
    const fixture = await createFixture("lib-easy-upgrade-");
    try {
      await linkSelfInto(fixture.root);
      await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
      const findings = await diagnose(fixture.root);
      const migration = findings.find((finding) => finding.name === "migrations");
      strictEqual(migration?.message, "no pending migrations");
    } finally {
      await fixture.remove();
    }
  });
});

describe("upgrade command", () => {
  test("applies pending codemods and bumps the dependency range", async () => {
    const fixture = await createFixture("lib-easy-upgrade-");
    try {
      await linkSelfInto(fixture.root);
      await fixture.write(
        "package.json",
        `${JSON.stringify(
          {
            name: "demo-lib",
            version: "0.1.0",
            type: "module",
            devDependencies: { "lib-easy": "^0.0.0" },
          },
          null,
          2,
        )}\n`,
      );
      await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
      const { runCommand } = await import("../cli/upgrade.ts");
      const previousCwd = process.cwd();
      process.chdir(fixture.root);
      let code = -1;
      try {
        code = await runCommand([]);
      } finally {
        process.chdir(previousCwd);
      }
      strictEqual(code, 0);
      const manifest = JSON.parse(await readFile(fixture.path("package.json"), "utf8")) as {
        devDependencies: Record<string, string>;
      };
      strictEqual(manifest.devDependencies["lib-easy"], `^${await runningVersion()}`);
      strictEqual(existsSync(fixture.path("tsconfig.build.json")), true);
    } finally {
      await fixture.remove();
    }
  });
});
