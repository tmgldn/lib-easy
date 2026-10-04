import { equal } from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { nodeSatisfiesRange, validateNpmName } from "../util/npm.ts";
import { applyContract } from "./apply.ts";
import { DEFAULT_CHECK_BUILD, libEasyRange } from "./contract.ts";
import { configFindings } from "./findings.ts";

async function tempProject(): Promise<string> {
  return await mkdtemp(join(tmpdir(), "lib-easy-sync-"));
}

async function writeManifest(root: string, pkg: unknown): Promise<void> {
  await writeFile(join(root, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
}

async function failureNames(root: string): Promise<string[]> {
  const findings = await configFindings(root);
  return findings.filter((finding) => !finding.ok).map((finding) => finding.name);
}

test("validateNpmName accepts valid names and rejects invalid ones", () => {
  equal(validateNpmName("my-lib").valid, true);
  equal(validateNpmName("@scope/my-lib").valid, true);
  for (const name of ["My-Lib", ".start", "_under", "has space", "a/b/c", "not~allowed", "fs"]) {
    equal(validateNpmName(name).valid, false, name);
  }
});

test("nodeSatisfiesRange handles the comparator forms a manifest carries", () => {
  equal(nodeSatisfiesRange("20.1.0", ">=20.1.0"), true);
  equal(nodeSatisfiesRange("20.0.9", ">=20.1.0"), false);
  equal(nodeSatisfiesRange("26.8.2", "^26.0.0"), true);
  equal(nodeSatisfiesRange("27.0.0", "^26.0.0"), false);
  equal(nodeSatisfiesRange("0.4.9", "~0.4.0"), true);
  equal(nodeSatisfiesRange("0.5.0", "~0.4.0"), false);
  equal(nodeSatisfiesRange("0.2.5", "^0.2.3"), true);
  equal(nodeSatisfiesRange("0.3.0", "^0.2.3"), false);
  equal(nodeSatisfiesRange("26.8.2", "26.x"), true);
  equal(nodeSatisfiesRange("26.8.2", "27.x"), false);
  equal(nodeSatisfiesRange("26.8.2", "20.1.0"), false);
  equal(nodeSatisfiesRange("26.8.2", ">=20.1.0 <27"), true);
});

test("applyContract converges a fresh project and is idempotent", async () => {
  const root = await tempProject();
  try {
    const first = await applyContract(root);
    const targets = first.outcomes.map((outcome) => outcome.target);
    for (const path of [
      "package.json",
      "tsconfig.json",
      "biome.json",
      ".gitignore",
      "lib/index.ts",
      "lib/index.test.ts",
      "cli/index.ts",
      "lib/cli/run.ts",
      ".git/hooks/pre-commit",
      ".git/hooks/commit-msg",
      ".git/hooks/pre-push",
    ]) {
      equal(existsSync(join(root, path)), true, path);
      equal(targets.includes(path), true, path);
    }
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    equal(pkg.scripts?.checkBuild, DEFAULT_CHECK_BUILD);
    equal(pkg.devDependencies?.["lib-easy"], libEasyRange());
    equal(first.rangeChanged, true);

    const second = await applyContract(root);
    equal(
      second.outcomes.every((outcome) => outcome.action === "kept"),
      true,
      JSON.stringify(second.outcomes),
    );
    equal(second.rangeChanged, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("applyContract with dryRun reports the drift without writing", async () => {
  const root = await tempProject();
  try {
    const result = await applyContract(root, { dryRun: true });
    equal(
      result.outcomes.some((outcome) => outcome.action === "created"),
      true,
    );
    equal(result.rangeChanged, false);
    equal(existsSync(join(root, "package.json")), false);
    equal(existsSync(join(root, "tsconfig.json")), false);
    equal(existsSync(join(root, ".git")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("applyContract keeps the generated hooks current", async () => {
  const root = await tempProject();
  try {
    await applyContract(root);
    await writeFile(join(root, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho stale\n");
    const result = await applyContract(root);
    const hook = result.outcomes.find((outcome) => outcome.target === ".git/hooks/pre-commit");
    equal(hook?.action, "updated");
    const after = await readFile(join(root, ".git", "hooks", "pre-commit"), "utf8");
    equal(after.startsWith("#!/usr/bin/env node"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("applyContract skips the consumer wiring for the lib-easy package itself", async () => {
  const root = await tempProject();
  try {
    await writeManifest(root, { name: "lib-easy", version: "0.0.0" });
    const result = await applyContract(root, { self: true });
    for (const outcome of result.outcomes) {
      equal(outcome.target.startsWith("package.json"), false, outcome.target);
      equal(outcome.target.startsWith(".git/hooks"), false, outcome.target);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("configFindings flags the tripwire, the invalid name and the restructured layout", async () => {
  const root = await tempProject();
  try {
    await writeManifest(root, { name: "Not Valid", scripts: { checkBuild: "exit 1" } });
    await mkdir(join(root, "cli", "sub"), { recursive: true });
    await writeFile(join(root, "cli", "sub", "x.ts"), "export const x = 1;\n");
    const failures = await failureNames(root);
    equal(failures.includes("name"), true);
    equal(failures.includes("checkBuild"), true);
    equal(failures.includes("entrypoint"), true);
    equal(failures.includes("package.json"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("configFindings accepts an implemented checkBuild and a satisfied engines range", async () => {
  const root = await tempProject();
  try {
    await writeManifest(root, {
      name: "example-lib",
      engines: { node: ">=20.1.0" },
      scripts: { checkBuild: "node ./check-build.mjs" },
    });
    const failures = await failureNames(root);
    equal(failures.includes("checkBuild"), false);
    equal(failures.includes("engines.node"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("configFindings flags the boilerplate checkBuild default once its test is gone", async () => {
  const root = await tempProject();
  try {
    await writeManifest(root, {
      name: "example-lib",
      scripts: { checkBuild: DEFAULT_CHECK_BUILD },
    });
    equal((await failureNames(root)).includes("checkBuild"), true);

    await mkdir(join(root, "lib"), { recursive: true });
    await writeFile(join(root, "lib", "index.test.ts"), "export {};\n");
    equal((await failureNames(root)).includes("checkBuild"), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("configFindings reports an engines range the running node misses", async () => {
  const root = await tempProject();
  try {
    await writeManifest(root, { name: "example-lib", engines: { node: ">=99.0.0" } });
    const failures = await failureNames(root);
    equal(failures.includes("engines.node"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
