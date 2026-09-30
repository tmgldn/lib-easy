import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * Codemod registry, keyed on the version a migration upgrades TO.
 * A project whose installed lib-easy is older than `version` has the migration
 * pending once that version ships: `lib-easy upgrade` applies it, `doctor`
 * reports it.
 */
export interface Codemod {
  version: string;
  description: string;
  /** Applies the migration; returns human-readable change notes. */
  apply(root: string): Promise<string[]>;
}

async function writeIfMissing(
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

const TSCONFIG_BUILD = `{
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

export const CODEMODS: Codemod[] = [
  {
    version: "0.0.1",
    description: "add tsconfig.build.json for the esm build step",
    apply: async (root: string) => {
      const created = await writeIfMissing(root, "tsconfig.build.json", TSCONFIG_BUILD);
      return created
        ? ["0.0.1: created tsconfig.build.json"]
        : ["0.0.1: tsconfig.build.json already present"];
    },
  },
];

/** Compares two semver strings; negative when a < b, 0 when equal, positive when a > b. */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string): number[] =>
    version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [aMajor = 0, aMinor = 0, aPatch = 0] = parse(a);
  const [bMajor = 0, bMinor = 0, bPatch = 0] = parse(b);
  if (aMajor !== bMajor) {
    return aMajor - bMajor;
  }
  if (aMinor !== bMinor) {
    return aMinor - bMinor;
  }
  return aPatch - bPatch;
}

/** Codemods between the installed version and the running version, exclusive..inclusive. */
export function pendingCodemods(installed: string, running: string): Codemod[] {
  return CODEMODS.filter(
    (codemod) =>
      compareVersions(codemod.version, installed) > 0 &&
      compareVersions(codemod.version, running) <= 0,
  );
}

/** The lib-easy version pinned in the project's dependencies, or null. */
export async function installedLibEasyVersion(root: string): Promise<string | null> {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) {
    return null;
  }
  const parsed = JSON.parse(await readFile(manifest, "utf8")) as {
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  };
  const range = parsed.devDependencies?.["lib-easy"] ?? parsed.dependencies?.["lib-easy"];
  if (range === undefined) {
    return null;
  }
  const match = /\d+\.\d+\.\d+/.exec(range);
  return match === null ? null : match[0];
}

/** Applies every pending codemod and returns the collected notes. */
export async function runPendingCodemods(
  root: string,
  installed: string,
  running: string,
): Promise<string[]> {
  const notes: string[] = [];
  for (const codemod of pendingCodemods(installed, running)) {
    notes.push(...(await codemod.apply(root)));
  }
  return notes;
}

/** Rewrites the lib-easy dependency range to the given version. */
export async function updateDependencyRange(root: string, version: string): Promise<boolean> {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) {
    return false;
  }
  const parsed = JSON.parse(await readFile(manifest, "utf8")) as {
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  };
  if (parsed.devDependencies?.["lib-easy"] !== undefined) {
    parsed.devDependencies["lib-easy"] = `^${version}`;
    await writeFile(manifest, `${JSON.stringify(parsed, null, 2)}\n`);
    return true;
  }
  if (parsed.dependencies?.["lib-easy"] !== undefined) {
    parsed.dependencies["lib-easy"] = `^${version}`;
    await writeFile(manifest, `${JSON.stringify(parsed, null, 2)}\n`);
    return true;
  }
  return false;
}
