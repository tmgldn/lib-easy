import { type Dirent, existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path/posix";
import { capture } from "../../util/spawn.ts";

export const HOOK_NAMES = ["pre-commit", "commit-msg", "pre-push"] as const;

export type HookName = (typeof HOOK_NAMES)[number];

const HOOK_COMMANDS: Record<HookName, string> = {
  "pre-commit": "preCommit",
  "commit-msg": "commitMsg",
  "pre-push": "prePush",
};

export function hookLauncher(name: HookName): string {
  return `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path/posix";

const require = createRequire(import.meta.url);
let libEasyRoot;
try {
  libEasyRoot = dirname(require.resolve("lib-easy/package.json"));
} catch (error) {
  console.error("hook ${name}: lib-easy is not installed; run npm install");
  console.error(error);
  process.exit(1);
}
const bin = join(libEasyRoot, "dist/src/run.js");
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

export function getHooksDir(): string | null {
  if (!existsSync(".git")) {
    return null;
  }
  const configured = capture("git", ["config", "core.hooksPath"]);
  const trimmed = configured.stdout.trim();
  if (configured.status !== 0 || trimmed === "") {
    return ".git/hooks";
  }
  return trimmed;
}

export function tsconfigJson(): string {
  return `{
  "extends": "lib-easy/tsconfig.json",
  "include": ["cli/**/*.ts", "src/**/*.ts"]
}
`;
}

export function biomeJson(): string {
  return `{
  "$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
  "extends": ["lib-easy/biome.json"],
  "files": {
    "includes": ["cli/**", "src/**", "types/**", "*.json"]
  }
}
`;
}

export function gitignoreText(): string {
  return `node_modules/
dist/
coverage/
*.tsbuildinfo
`;
}

export const DEFAULT_CHECK_BUILD = "node --test dist/src/index.test.js";

export interface SeedFile {
  /** Project-relative path. */
  path: string;
  content: string;
}

export const SRC_SEEDS: SeedFile[] = [
  {
    path: "src/index.ts",
    content: `#!/usr/bin/env node
export function greet(name: string): string {
  return \`hello, \${name}\`;
}

export function run(_args: string[]): Promise<number> {
  process.stdout.write(\`\${greet("world")}\\n\`);
  return Promise.resolve(0);
}

// Development entrypoint: \`node src/index.ts\` runs the cli without a build.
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
    path: "src/index.test.ts",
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

async function listDir(path: string): Promise<Dirent[]> {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

export async function hasNoTs(dir: string): Promise<boolean> {
  const entries = await listDir(dir);
  if (entries.some((entry) => !entry.isDirectory() && entry.name.endsWith(".ts"))) {
    return false;
  }
  const subdirs = entries.filter((entry) => entry.isDirectory());
  const nested = await Promise.all(subdirs.map((entry) => hasNoTs(join(dir, entry.name))));
  return nested.every((pristine) => pristine);
}

export async function entrypointExists(): Promise<boolean> {
  if (!(await hasNoTs("src"))) {
    return true;
  }
  const cliEntries = await listDir("cli");
  return cliEntries.some((entry) => entry.isFile() && entry.name.endsWith(".ts"));
}
