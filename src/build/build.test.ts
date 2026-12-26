import { deepStrictEqual, rejects } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ExpectedError } from "../util/error.ts";
import { build } from "./build.ts";

function createFixture(withHooks: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), "le-build-"));
  const scripts: Record<string, string> = { build: "node build-wrapper.mjs" };
  if (withHooks) {
    scripts["build-post"] = "node build-post.mjs";
    scripts["build-check"] = "node build-check.mjs";
  }

  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "dist"));
  symlinkSync(
    fileURLToPath(new URL("../../node_modules", import.meta.url)),
    join(dir, "node_modules"),
    "dir",
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "build-hook-fixture",
      type: "module",
      exports: withHooks
        ? {
            ".": {
              import: "./dist/index.js",
              require: "./dist/cjs/index.js",
            },
          }
        : { ".": "./dist/index.js" },
      scripts,
      devDependencies: { typescript: "7.1.2" },
    }),
  );
  writeFileSync(
    join(dir, "tsconfig.build.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2023",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        rootDir: "src",
        outDir: "dist",
        strict: true,
        skipLibCheck: true,
      },
      include: ["src/**/*.ts"],
    }),
  );
  writeFileSync(join(dir, "src/index.ts"), 'export const format: string = "esm";\n');
  writeFileSync(join(dir, "dist/stale.js"), "stale\n");
  writeFileSync(
    join(dir, "build-wrapper.mjs"),
    `import { build } from ${JSON.stringify(new URL("./build.ts", import.meta.url).href)};\nawait build();\n`,
  );

  if (withHooks) {
    writeFileSync(
      join(dir, "build-post.mjs"),
      String.raw`import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
if (!existsSync("dist/index.js")) {
  throw new Error("build-post ran before the automatic build");
}
if (existsSync("dist/stale.js")) {
  throw new Error("build-post ran before dist was cleaned");
}
mkdirSync("dist/cjs", { recursive: true });
writeFileSync("dist/cjs/index.js", "module.exports = {};\n");
writeFileSync("dist/cjs/package.json", JSON.stringify({ type: "commonjs" }));
appendFileSync("order.log", "post\n");
`,
    );
    writeFileSync(
      join(dir, "build-check.mjs"),
      String.raw`import { appendFileSync, existsSync, readFileSync } from "node:fs";
if (!existsSync("dist/index.js") || !existsSync("dist/cjs/index.js")) {
  throw new Error("build-check ran before both outputs existed");
}
if (readFileSync("order.log", "utf8") !== "post\n") {
  throw new Error("build-check ran before build-post");
}
appendFileSync("order.log", "check\n");
`,
    );
  }
  return dir;
}

async function inFixture(dir: string, fn: () => Promise<void>): Promise<void> {
  const previous = process.cwd();
  try {
    process.chdir(dir);
    await fn();
  } finally {
    process.chdir(previous);
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertHookOutput(dir: string): void {
  deepStrictEqual(existsSync(join(dir, "dist/stale.js")), false);
  deepStrictEqual(existsSync(join(dir, "dist/index.js")), true);
  deepStrictEqual(existsSync(join(dir, "dist/cjs/index.js")), true);
  deepStrictEqual(readFileSync(join(dir, "order.log"), "utf8"), "post\ncheck\n");
  deepStrictEqual(existsSync(join(dir, "tsconfig.tmp.json")), false);
}

test("build runs build-post before export validation and build-check afterward", async () => {
  const dir = createFixture(true);
  await inFixture(dir, async () => {
    await build();
    assertHookOutput(dir);
  });
});

test("npm run build runs each optional build hook exactly once", () => {
  const dir = createFixture(true);
  try {
    const result = spawnSync("npm", ["run", "build"], {
      cwd: dir,
      encoding: "utf8",
    });
    deepStrictEqual(result.error, undefined);
    deepStrictEqual(result.status, 0, result.stdout + result.stderr);
    assertHookOutput(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("build succeeds when optional hooks are absent", async () => {
  const dir = createFixture(false);
  await inFixture(dir, async () => {
    await build();
    deepStrictEqual(existsSync(join(dir, "dist/stale.js")), false);
    deepStrictEqual(existsSync(join(dir, "dist/index.js")), true);
    deepStrictEqual(existsSync(join(dir, "dist/cjs/index.js")), false);
    deepStrictEqual(existsSync(join(dir, "order.log")), false);
    deepStrictEqual(existsSync(join(dir, "tsconfig.tmp.json")), false);
  });
});

test("build-check does not run when export validation fails", async () => {
  const dir = createFixture(true);
  const packagePath = join(dir, "package.json");
  const pkgJson = JSON.parse(readFileSync(packagePath, "utf8"));
  pkgJson.exports["."].require = "./dist/missing.js";
  writeFileSync(packagePath, JSON.stringify(pkgJson));

  await inFixture(dir, async () => {
    await rejects(build(), (error: unknown) => error instanceof ExpectedError);
    deepStrictEqual(readFileSync(join(dir, "order.log"), "utf8"), "post\n");
  });
});
