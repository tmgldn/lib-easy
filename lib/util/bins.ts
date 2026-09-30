import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/**
 * Resolves an executable shipped by one of lib-easy's own dependencies
 * (typescript, biome), whether or not it was hoisted to the top level.
 */
export function dependencyBin(packageName: string, relativeBinPath: string): string {
  const require = createRequire(import.meta.url);
  const manifestPath = require.resolve(`${packageName}/package.json`);
  const binPath = join(manifestPath, "..", relativeBinPath);
  if (!existsSync(binPath)) {
    throw new Error(`cannot find ${packageName} binary at ${binPath}`);
  }
  return binPath;
}

export function tscBin(): string {
  return dependencyBin("typescript", "bin/tsc");
}

export function biomeBin(): string {
  return dependencyBin("@biomejs/biome", "bin/biome");
}
