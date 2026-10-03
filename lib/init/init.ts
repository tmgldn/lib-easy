import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { migrationsUpTo } from "../upgrade/migrations.ts";
import { libEasyRoot } from "../util/self.ts";

export interface InitOptions {
  /** npm package name of the new library. */
  name: string;
  /** Installed version of lib-easy, recorded as a devDependency. */
  libEasyVersion: string;
}

/** Absolute path of the running lib-easy package root. */
/** Version of the running lib-easy package itself. */
export { libEasyRoot, libEasyVersion } from "../util/self.ts";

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
 * Initialises a lib project by running the seed migration chain: every
 * migration up to the running version, in order, so a fresh project and an
 * upgraded one converge on the same files. Existing files are never
 * overwritten, and package.json keys the project already defines are kept.
 * Returns the list of touched files, relative to the root.
 */
export async function initProject(root: string, options: InitOptions): Promise<string[]> {
  const touched: string[] = [];
  for (const migration of await migrationsUpTo(options.libEasyVersion)) {
    if (await migration.canApply(root, options)) {
      touched.push(...(await migration.apply(root, options)));
    }
  }
  return [...new Set(touched)];
}
