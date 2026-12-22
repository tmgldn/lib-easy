import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path/posix";
import { ExpectedError } from "./error.ts";
import { readExec } from "./exec.ts";
import { writeFileAtomic } from "./fs.ts";
import { gitDir } from "./git.ts";

const CACHE_FILE = "lib-easy-size-cache.json";
const NODE_MODULES_MARKER = "node_modules/";

/** Format a byte count the way the size badge displays it, e.g. 987B, 23.1kB, 1.5MB. */
export function formatSize(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes}B`;
  }
  if (bytes < 1_000_000) {
    return `${Number((bytes / 1000).toFixed(1))}kB`;
  }
  return `${Number((bytes / 1_000_000).toFixed(1))}MB`;
}

export interface DepRef {
  name: string;
  version: string;
  path: string;
}

interface LockfileEntry {
  version?: unknown;
  dev?: unknown;
  optional?: unknown;
  link?: unknown;
}

/**
 * Production dependency closure from package-lock.json (lockfileVersion 3): every
 * installed copy of a runtime dependency, transitive included. Dev-only entries and
 * links are excluded. Optional entries count only when actually installed on this
 * machine, which is how npm resolves platform and libc variants (on a glibc machine
 * only the glibc binary directory exists, even though the musl one matches os/cpu).
 */
export function productionDeps(lockfile: unknown): DepRef[] {
  if (typeof lockfile !== "object" || lockfile === null || !("packages" in lockfile)) {
    throw new ExpectedError(
      "package-lock.json has no packages map (lockfileVersion 3 required); run npm install to regenerate it",
    );
  }
  const packages: unknown = lockfile.packages;
  if (typeof packages !== "object" || packages === null || Array.isArray(packages)) {
    throw new ExpectedError(
      "package-lock.json has no packages map (lockfileVersion 3 required); run npm install to regenerate it",
    );
  }
  const deps: DepRef[] = [];
  for (const [path, entry] of Object.entries(packages as Record<string, LockfileEntry>)) {
    if (path === "" || entry.dev === true || entry.link === true) {
      continue;
    }
    if (entry.optional === true && !existsSync(path)) {
      continue;
    }
    const markerIndex = path.lastIndexOf(NODE_MODULES_MARKER);
    const version = typeof entry.version === "string" ? entry.version : "";
    if (markerIndex === -1 || version === "") {
      throw new ExpectedError(
        `cannot read name or version of dependency at ${path} in package-lock.json`,
      );
    }
    deps.push({ name: path.slice(markerIndex + NODE_MODULES_MARKER.length), version, path });
  }
  return deps;
}

/** Parse the stdout of `npm view <name>@<version> dist.unpackedSize --json` into bytes. */
export function parseUnpackedSize(stdout: string): number | null {
  const text = stdout.trim();
  if (text === "") {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    const value = Array.isArray(parsed) ? parsed[0] : parsed;
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Recursive byte sum of an installed package directory. Nested node_modules are
 * excluded (they are separate lockfile entries, counted separately) and symlinks
 * are skipped.
 */
export async function dirSize(path: string): Promise<number> {
  let total = 0;
  for (const dirent of await readdir(path, { withFileTypes: true })) {
    if (dirent.isSymbolicLink()) {
      continue;
    }
    const child = join(path, dirent.name);
    if (dirent.isDirectory()) {
      if (dirent.name !== "node_modules") {
        total += await dirSize(child);
      }
    } else if (dirent.isFile()) {
      total += (await stat(child)).size;
    }
  }
  return total;
}

type SizeCache = Record<string, number>;

async function readCache(dir: string): Promise<SizeCache> {
  try {
    const parsed = JSON.parse(await readFile(join(dir, CACHE_FILE), "utf8")) as unknown;
    const cache: SizeCache = {};
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          cache[key] = value;
        }
      }
    }
    return cache;
  } catch {
    return {};
  }
}

async function fetchRegistrySize(name: string, version: string): Promise<number | null> {
  const result = await readExec("npm", [
    "view",
    `${name}@${version}`,
    "dist.unpackedSize",
    "--json",
    "--no-offline",
  ]);
  if (result.exitCode !== 0) {
    return null;
  }
  return parseUnpackedSize(
    result.output
      .filter(([type]) => type === "stdout")
      .map(([, text]) => text)
      .join(""),
  );
}

/** The package's own unpacked size via a single dry-run pack: no publish, no scripts. */
async function ownUnpackedSize(): Promise<number> {
  // --ignore-scripts: packing must not re-enter lib-easy hooks (e.g. prepublishOnly)
  const result = await readExec("npm", ["pack", "--dry-run", "--ignore-scripts", "--json"]);
  if (result.exitCode) {
    throw new ExpectedError("npm pack --dry-run failed", result.output);
  }
  const stdout = result.output
    .filter(([type]) => type === "stdout")
    .map(([, text]) => text)
    .join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new ExpectedError("could not parse npm pack output", result.output);
  }
  // npm outputs either an array of pack results or an object keyed by package name
  const entry: unknown = Array.isArray(parsed)
    ? parsed[0]
    : typeof parsed === "object" && parsed !== null
      ? Object.values(parsed)[0]
      : undefined;
  const size =
    typeof entry === "object" && entry !== null && "unpackedSize" in entry
      ? entry.unpackedSize
      : undefined;
  if (typeof size !== "number") {
    throw new ExpectedError("could not read unpackedSize from npm pack output", result.output);
  }
  return size;
}

/**
 * Install size: the package's own unpacked size plus every production dependency
 * copy's unpacked size, so the badge shows the footprint a consumer actually
 * installs. Dependency sizes come from the registry, cached per name@version in
 * .git/lib-easy-size-cache.json; when the registry cannot answer, the installed
 * directory is measured instead, and only a dependency that is neither cached,
 * fetchable nor installed is a loud error. Returns the formatted total.
 */
export async function getInstallSize(): Promise<string> {
  const own = await ownUnpackedSize();
  let lockfile: unknown;
  try {
    lockfile = JSON.parse(await readFile("package-lock.json", "utf8")) as unknown;
  } catch {
    throw new ExpectedError("package-lock.json is missing or invalid; run npm install first");
  }
  const deps = productionDeps(lockfile);
  const dir = await gitDir();
  const cache = await readCache(dir);
  let total = own;
  let cacheChanged = false;
  await Promise.all(
    deps.map(async (dep) => {
      const key = `${dep.name}@${dep.version}`;
      const cached = cache[key];
      if (typeof cached === "number") {
        total += cached;
        return;
      }
      const registry = await fetchRegistrySize(dep.name, dep.version);
      if (registry !== null) {
        cache[key] = registry;
        cacheChanged = true;
        total += registry;
        return;
      }
      if (!existsSync(dep.path)) {
        throw new ExpectedError(
          `could not determine the install size of ${key}: registry lookup failed and ${dep.path} is not installed`,
        );
      }
      total += await dirSize(dep.path);
    }),
  );
  if (cacheChanged) {
    await writeFileAtomic(join(dir, CACHE_FILE), `${JSON.stringify(cache, null, 2)}\n`);
  }
  return formatSize(total);
}
