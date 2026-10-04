import { existsSync } from "node:fs";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { capture } from "../util/spawn.ts";

/** Hook files lib-easy installs and wires through `core.hooksPath`. */
export const HOOK_NAMES = ["pre-commit", "commit-msg", "pre-push"] as const;

export type HookName = (typeof HOOK_NAMES)[number];

/** The CLI command each git hook dispatches to. */
function hookCommand(name: HookName): string {
  switch (name) {
    case "pre-commit":
      return "preCommit";
    case "commit-msg":
      return "commitMsg";
    case "pre-push":
      return "prePush";
  }
}

function hookLauncher(name: HookName): string {
  const command = hookCommand(name);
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
const result = spawnSync(process.execPath, [bin, "${command}", ...process.argv.slice(2)], {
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

export interface HookInstallResult {
  written: string[];
  hooksPathConfigured: boolean;
  gitError?: string;
}

/** Writes the generated hook files and points `core.hooksPath` at them. */
export async function installHooks(root: string): Promise<HookInstallResult> {
  const hooksDir = readHooksPath(root);
  if (hooksDir) {
    await mkdir(hooksDir, { recursive: true });
    const written: string[] = [];
    await Promise.all(
      HOOK_NAMES.map(async (name) => {
        const path = join(hooksDir, name);
        await writeFile(path, hookLauncher(name));
        // biome-ignore lint/style/noMagicNumbers: adds executable bit
        await chmod(path, 0o755);
        written.push(`${hooksDir}/${name}`);
      }),
    );
    return {
      written,
      hooksPathConfigured: true,
      gitError: undefined,
    };
  }
  return {
    written: [],
    hooksPathConfigured: false,
    gitError: "Git repo has not yet been created",
  };
}

/** Reads `core.hooksPath` for the repo at root, or null when unset or no git repo. */
export function readHooksPath(root: string): string | null {
  const gitPath = join(root, ".git");
  const defaultHooksPath = join(gitPath, "hooks");
  if (existsSync(gitPath)) {
    const result = capture("git", ["config", "core.hooksPath"], { cwd: root });
    if (result.status !== 0) {
      return defaultHooksPath;
    }
    return result.stdout.trim();
  }
  return null;
}
