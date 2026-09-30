import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createFixture } from "../fixture/fixture.ts";
import { initProject, libEasyRoot, linkSelfInto } from "../init/init.ts";
import { capture } from "../util/spawn.ts";
import { buildProject } from "./build.ts";

describe("buildProject", () => {
  test("builds an initialised project with declarations and a bin", async () => {
    const fixture = await createFixture("lib-easy-build-");
    try {
      await linkSelfInto(fixture.root);
      await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
      const result = await buildProject(fixture.root);
      deepStrictEqual(result.bins, ["dist/bin/demo-lib.js"]);
      strictEqual(existsSync(fixture.path("dist/cli/index.js")), true);
      strictEqual(existsSync(fixture.path("dist/lib/index.js")), true);
      strictEqual(existsSync(fixture.path("dist/lib/index.d.ts")), true);
      strictEqual(existsSync(fixture.path("dist/cli/index.d.ts")), true);
      const bin = await readFile(fixture.path("dist/bin/demo-lib.js"), "utf8");
      strictEqual(bin.startsWith("#!/usr/bin/env node"), true);
    } finally {
      await fixture.remove();
    }
  });

  test("missing cli folder produces no bin and no error", async () => {
    const fixture = await createFixture("lib-easy-build-");
    try {
      await linkSelfInto(fixture.root);
      await initProject(fixture.root, { name: "api-only", libEasyVersion: "0.0.1" });
      const { rm } = await import("node:fs/promises");
      await rm(fixture.path("cli"), { recursive: true });
      const result = await buildProject(fixture.root);
      strictEqual(result.bins.length, 0);
      strictEqual(existsSync(fixture.path("dist/lib/index.js")), true);
    } finally {
      await fixture.remove();
    }
  });

  test("emitted imports are rewritten to .js", async () => {
    const fixture = await createFixture("lib-easy-build-");
    try {
      await linkSelfInto(fixture.root);
      await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
      await buildProject(fixture.root);
      const entry = await readFile(fixture.path("dist/cli/index.js"), "utf8");
      strictEqual(entry.includes("../lib/cli/run.js"), true);
    } finally {
      await fixture.remove();
    }
  });
});

describe("standing dependency: pack, install, run", () => {
  test("a packed lib-easy installs into a fixture and its bin runs", async () => {
    const repoRoot = libEasyRoot();
    await buildProject(repoRoot);
    strictEqual(existsSync(join(repoRoot, "dist/bin/lib-easy.js")), true);

    const fixture = await createFixture("lib-easy-pack-");
    try {
      // A package.json without devDependencies so npm install only takes the tarball.
      await fixture.write(
        "package.json",
        `${JSON.stringify({ name: "pack-host", version: "0.1.0", type: "module" }, null, 2)}\n`,
      );
      await initProject(fixture.root, { name: "pack-host", libEasyVersion: "0.0.1" });

      const pack = capture("npm", ["pack", "--pack-destination", fixture.root], { cwd: repoRoot });
      strictEqual(pack.status, 0, `${pack.stdout}${pack.stderr}`);
      // The tarball is named after the current version, whatever the release flow set it to.
      const repoVersion = (
        JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { version?: string }
      ).version;
      const tarball = `${fixture.root}/lib-easy-${repoVersion}.tgz`;
      strictEqual(existsSync(tarball), true, "expected a packed tarball");

      const install = capture("npm", ["install", "--no-save", "--no-audit", "--no-fund", tarball], {
        cwd: fixture.root,
      });
      strictEqual(install.status, 0, `${install.stdout}${install.stderr}`);

      const bin = join(fixture.root, "node_modules/.bin/lib-easy");
      strictEqual(existsSync(bin), true, "expected the installed lib-easy bin");

      const run = capture(bin, ["check"], { cwd: fixture.root });
      strictEqual(run.status, 0, `${run.stdout}${run.stderr}`);
      strictEqual(`${run.stdout}`.includes("check: ok"), true);
    } finally {
      await fixture.remove();
    }
  });
});
