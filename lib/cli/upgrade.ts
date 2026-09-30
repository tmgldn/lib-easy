import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { libEasyRoot } from "../init/init.ts";
import {
  installedLibEasyVersion,
  pendingCodemods,
  runPendingCodemods,
  updateDependencyRange,
} from "../upgrade/codemods.ts";
import { printLine } from "../util/out.ts";

async function runningVersion(): Promise<string> {
  const manifest = await readFile(join(libEasyRoot(), "package.json"), "utf8");
  const parsed = JSON.parse(manifest) as { version?: string };
  return parsed.version ?? "0.0.0";
}

/** `lib-easy upgrade`: upgrades the dependency range and runs pending codemods. */
export async function runCommand(_args: string[]): Promise<number> {
  const root = process.cwd();
  const installed = await installedLibEasyVersion(root);
  if (installed === null) {
    printLine("upgrade: no lib-easy dependency found in package.json");
    return 1;
  }
  const latest = await runningVersion();
  const pending = pendingCodemods(installed, latest);
  if (pending.length === 0) {
    printLine(`upgrade: lib-easy ${installed} is up to date, no migrations needed`);
    return 0;
  }
  for (const codemod of pending) {
    printLine(`upgrade: applying migration for ${codemod.version}: ${codemod.description}`);
  }
  const notes = await runPendingCodemods(root, installed, latest);
  for (const note of notes) {
    printLine(`upgrade: ${note}`);
  }
  const updated = await updateDependencyRange(root, latest);
  if (!updated) {
    printLine("upgrade: could not update the dependency range");
    return 1;
  }
  printLine(`upgrade: lib-easy dependency range updated to ^${latest}`);
  printLine("upgrade: run `npm install` to fetch the new version");
  return 0;
}
