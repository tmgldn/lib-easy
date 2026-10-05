/**
 * The lib-easy contract: the desired end state of a project, derived from the
 * running lib-easy itself. Sync diffs a project against this state; there is
 * no version ledger, so the same computation serves a fresh project and an
 * upgraded one alike.
 */

import { type Dirent, existsSync, readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { jsonText } from "../util/json.ts";
import { libEasyVersion } from "../util/self.ts";
import { capture } from "../util/spawn.ts";

/** Git hooks lib-easy owns, wired through `core.hooksPath`. */
export const HOOK_NAMES = ["pre-commit", "commit-msg", "pre-push"] as const;

export type HookName = (typeof HOOK_NAMES)[number];

const HOOK_COMMANDS: Record<HookName, string> = {
  "pre-commit": "preCommit",
  "commit-msg": "commitMsg",
  "pre-push": "prePush",
};

/** The generated launcher a git hook runs: it dispatches into the installed lib-easy. */
export function hookLauncher(name: HookName): string {
  return `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
let libEasyRoot;
try {
  libEasyRoot = dirname(require.resolve("lib-easy/package.json"));
} catch (error) {
  console.error("hook ${name}: lib-easy is not installed; run npm install");
  console.error(error);
  process.exit(1);
}
const bin = join(libEasyRoot, "dist/lib/cli/run.js");
const result = spawnSync(process.execPath, [bin, "${HOOK_COMMANDS[name]}", ...process.argv.slice(2)], {
  stdio: "inherit",
});
if (result.error !== undefined) {
  console.error("hook ${name}: could not run lib-easy");
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
`;
}

/**
 * The directory git looks in for hooks, project-relative: `core.hooksPath`
 * when configured, the `.git/hooks` default otherwise. Null when the
 * directory is not inside a git repository.
 */
export function hooksDir(root: string): string | null {
  if (!existsSync(join(root, ".git"))) {
    return null;
  }
  const configured = capture("git", ["config", "core.hooksPath"], { cwd: root });
  const trimmed = configured.stdout.trim();
  if (configured.status !== 0 || trimmed === "") {
    return ".git/hooks";
  }
  return trimmed;
}

/** The tsconfig a consumer project extends the shared lib-easy base with. */
export function tsconfigJson(): string {
  return `{
  "extends": "lib-easy/tsconfig.json",
  "compilerOptions": { "rootDir": "." },
  "include": ["cli/**/*.ts", "lib/**/*.ts"]
}
`;
}

/** The biome config a consumer project extends the shared lib-easy base with. */
export function biomeJson(): string {
  return `{
  "$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
  "extends": ["lib-easy/biome.json"],
  "files": {
    "includes": ["cli/**", "lib/**", "types/**", "*.json"]
  }
}
`;
}

/** A minimal .gitignore: the tool output a lib-easy project must not commit. */
export function gitignoreText(): string {
  return `node_modules/
dist/
coverage/
*.tsbuildinfo
`;
}

/**
 * The checkBuild a fresh project starts from: a single test of the boilerplate
 * package through its one entrypoint, used as both cli and api, run against
 * the build output. It is the template default, not the project's own check —
 * each lib replaces it.
 */
export const DEFAULT_CHECK_BUILD = "node --test dist/lib/index.test.js";

/** The package.json scripts lib-easy seeds; user-owned, so never overwritten. */
export const SEEDED_SCRIPTS: Record<string, string> = {
  dev: "lib-easy dev",
  coverage: "lib-easy coverage",
  build: "lib-easy build",
  checkBuild: DEFAULT_CHECK_BUILD,
  test: 'node --test "lib/**/*.test.ts"',
  prepublishOnly: "lib-easy prePublish",
};

/**
 * The exports lib-easy seeds: the package root through its single entrypoint.
 * User-owned, so never overwritten.
 */
export const SEEDED_EXPORTS: Record<string, string> = {
  ".": "./dist/lib/index.js",
};

const scopedPackagePrefix = /^@[^/]+\//;

/**
 * The bin lib-easy seeds: the package's single entrypoint, compiled, named
 * after the package. The source seed carries the shebang, so the build
 * output runs as-is. User-owned, so never overwritten.
 */
export function seededBin(name: string): Record<string, string> {
  return { [name.replace(scopedPackagePrefix, "")]: "./dist/lib/index.js" };
}

/** The lifecycle scripts lib-easy is allowed to run in a consumer project. */
export const ALLOWED_SCRIPTS: Record<string, string> = {
  "lib-easy": "*",
};

/** The oldest node a lib-easy project supports. */
export const ENGINES_NODE = ">=20.1.0";

/** The devDependency range that tracks the running lib-easy version. */
export function libEasyRange(): string {
  return `^${libEasyVersion()}`;
}

/** A boilerplate file sync seeds into a pristine slot. */
export interface SeedFile {
  /** Project-relative path. */
  path: string;
  content: string;
}

/**
 * The hello-world lib slot, seeded only when `lib/` has no .ts files at all.
 * The single entrypoint follows the pattern of lib-easy's own `lib/cli/run.ts`:
 * the same file is both the api (it exports `greet` and `run`) and the cli
 * (its shebang makes the compiled file a bin, and the `import.meta.main`
 * block runs it directly in development). The seeded `exports` and `bin`
 * point at its compiled output.
 */
export const LIB_SEEDS: SeedFile[] = [
  {
    path: "lib/index.ts",
    content: `#!/usr/bin/env node
export function greet(name: string): string {
  return \`hello, \${name}\`;
}

/** CLI entrypoint: prints the greeting; returns a process exit code. */
export function run(_args: string[]): Promise<number> {
  process.stdout.write(\`\${greet("world")}\\n\`);
  return Promise.resolve(0);
}

// Development entrypoint: \`node lib/index.ts\` runs the cli without a build.
if (import.meta.main === true) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    },
  );
}
`,
  },
  {
    path: "lib/index.test.ts",
    content: `import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { greet, run } from "./index.ts";

test("the boilerplate package works from both cli and api", async () => {
  strictEqual(greet("world"), "hello, world");
  strictEqual(await run([]), 0);
});
`,
  },
];

/** A fresh package.json: only what the toolchain needs to run its own scripts. */
export function newPackageJson(name: string): string {
  return jsonText({ name, type: "module", version: "0.1.0" });
}

/** The name in package.json, or null when there is no readable manifest name. */
export function manifestName(root: string): string | null {
  const manifestPath = join(root, "package.json");
  if (!existsSync(manifestPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { name?: unknown };
    return typeof parsed.name === "string" && parsed.name !== "" ? parsed.name : null;
  } catch {
    return null;
  }
}

/** The package name of the project at root: the manifest name, else the directory name. */
export function packageName(root: string): string {
  return manifestName(root) ?? basename(root);
}

/** Lists a directory, empty when it does not exist. */
async function listDir(path: string): Promise<Dirent[]> {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * True when the directory holds no .ts file at any depth. A missing directory
 * counts as pristine: the slot is free to seed.
 */
export async function hasNoTs(root: string, dir: string): Promise<boolean> {
  const entries = await listDir(join(root, dir));
  if (entries.some((entry) => !entry.isDirectory() && entry.name.endsWith(".ts"))) {
    return false;
  }
  const subdirs = entries.filter((entry) => entry.isDirectory());
  const nested = await Promise.all(subdirs.map((entry) => hasNoTs(root, join(dir, entry.name))));
  return nested.every((pristine) => pristine);
}

/**
 * The entrypoint invariant: a top-level `cli/*.ts` or any .ts file under
 * `lib/`. A project with no entrypoint and non-pristine slots has been
 * restructured away from the contract; with pristine slots it is just an
 * unstarted seed.
 */
export async function entrypointExists(root: string): Promise<boolean> {
  if (!(await hasNoTs(root, "lib"))) {
    return true;
  }
  const cliEntries = await listDir(join(root, "cli"));
  return cliEntries.some((entry) => entry.isFile() && entry.name.endsWith(".ts"));
}
