import { existsSync, readFileSync } from "node:fs";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { jsonText } from "../util/json.ts";

export interface InitOptions {
  /** npm package name of the new library. */
  name: string;
  /** Installed version of lib-easy, recorded as a devDependency. */
  libEasyVersion: string;
}

const GREETING = `export function greet(name: string): string {
  return \`hello, \${name}\`;
}
`;

const CLI_RUNNER = `export function run(_args: string[]): Promise<number> {
  process.stdout.write("todo: implement the cli\\n");
  return Promise.resolve(0);
}
`;

const TEST_SKELETON = `import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { greet } from "./index.ts";

test("greet", () => {
  strictEqual(greet("world"), "hello, world");
});
`;

/** Writes a file only when it does not exist yet; true when it was created. */
export async function writeIfMissing(
  root: string,
  relativePath: string,
  content: string,
): Promise<boolean> {
  const absolute = join(root, relativePath);
  if (existsSync(absolute)) {
    return false;
  }
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
  return true;
}

const scopedPackagePrefix = /^@[^/]+\//;

function packageJsonContent(options: InitOptions): string {
  const binName = options.name.replace(scopedPackagePrefix, "");
  const content = {
    name: options.name,
    version: "0.1.0",
    type: "module",
    exports: {
      ".": "./dist/cli/index.js",
    },
    bin: {
      [binName]: `./dist/bin/${binName}.js`,
    },
    files: ["dist"],
    engines: {
      node: ">=20.1.0",
    },
    scripts: {
      dev: "lib-easy dev",
      build: "lib-easy build",
      "check-build": "exit 1",
      test: 'node --test "lib/**/*.test.ts"',
    },
    precommit: [["lib/**/*.ts", "npx @biomejs/biome check --write"]],
    devDependencies: {
      "lib-easy": `^${options.libEasyVersion}`,
    },
  };
  return jsonText(content);
}

const TSCONFIG_CONTENT = `{
  "extends": "lib-easy/tsconfig.json",
  "include": ["cli/**/*.ts", "lib/**/*.ts"]
}
`;

export const TSCONFIG_BUILD_CONTENT = `{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "declaration": true,
    "outDir": "dist",
    "rootDir": "."
  },
  "exclude": ["lib/**/*.test.ts"]
}
`;

const BIOME_CONTENT = `{
  "$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
  "extends": ["lib-easy/biome.json"],
  "files": {
    "includes": ["cli/**", "lib/**", "types/**", "*.json"]
  }
}
`;

const CLI_ENTRY = `export { run } from "../lib/cli/run.ts";
`;

const GITIGNORE = `node_modules/
dist/
.lib-easy/
`;

/** Absolute path of the running lib-easy package root. */
export function libEasyRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
      if (parsed.name === "lib-easy") {
        return dir;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error("could not locate the lib-easy package root");
    }
    dir = parent;
  }
}

/** Version of the running lib-easy package itself. */
export function libEasyVersion(): string {
  const manifest = readFileSync(join(libEasyRoot(), "package.json"), "utf8");
  return (JSON.parse(manifest) as { version?: string }).version ?? "0.0.0";
}

/** Links the running lib-easy (and its @types/node) into a project's node_modules. */
export async function linkSelfInto(root: string): Promise<void> {
  await mkdir(join(root, "node_modules"), { recursive: true });
  const target = join(root, "node_modules/lib-easy");
  if (!existsSync(target)) {
    await symlink(libEasyRoot(), target, "dir");
  }
  const selfRoot = libEasyRoot();
  const nodeTypesSource = join(selfRoot, "node_modules", "@types", "node");
  if (existsSync(nodeTypesSource)) {
    const atTypes = join(root, "node_modules", "@types");
    await mkdir(atTypes, { recursive: true });
    const nodeTypesTarget = join(atTypes, "node");
    if (!existsSync(nodeTypesTarget)) {
      await symlink(nodeTypesSource, nodeTypesTarget, "dir");
    }
  }
}

/**
 * Initialises a lib project: package.json, configs extending lib-easy's,
 * and lib/ and cli/ skeletons. Existing files are never overwritten.
 * Returns the list of created files, relative to the root.
 */
export async function initProject(root: string, options: InitOptions): Promise<string[]> {
  const files: [relativePath: string, content: string][] = [
    ["package.json", packageJsonContent(options)],
    ["tsconfig.json", TSCONFIG_CONTENT],
    ["tsconfig.build.json", TSCONFIG_BUILD_CONTENT],
    ["biome.json", BIOME_CONTENT],
    ["cli/index.ts", CLI_ENTRY],
    ["lib/index.ts", GREETING],
    ["lib/cli/run.ts", CLI_RUNNER],
    ["lib/index.test.ts", TEST_SKELETON],
    [".gitignore", GITIGNORE],
  ];
  const written: string[] = [];
  for (const [relativePath, content] of files) {
    if (await writeIfMissing(root, relativePath, content)) {
      written.push(relativePath);
    }
  }
  return written;
}
