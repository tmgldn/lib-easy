/**
 * The npm registry seam of the release flow, absorbing pub-time: the latest
 * published version of a name and, when it exists, whether the current npm
 * user may publish it. Unreachable registry answers degrade to a warning when
 * offline and to a hard error when the registry is reachable.
 */

import { lookup } from "node:dns/promises";
import { capture, runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";
import { parseVersion, type Version } from "./version.ts";

export interface PublishedVersion {
  /** The latest version on the registry, or null when never published. */
  version: Version | null;
  warning?: string;
}

export interface RegistryOwnership {
  /** True when the current npm user may publish the package. */
  owned: boolean;
  /** A hard problem that must refuse the release, e.g. no npm login. */
  error?: string;
  /** A soft problem logged as a warning, e.g. no network. */
  warning?: string;
}

async function isOnline(): Promise<boolean> {
  try {
    await lookup("registry.npmjs.org");
    return true;
  } catch {
    return false;
  }
}

/** Latest published version on the npm registry; null when never published. */
export async function resolvePublishedVersion(
  name: string,
  root: string,
): Promise<PublishedVersion> {
  const result = capture("npm", ["show", name, "version"], { cwd: root });
  if (result.status === 0) {
    const version = parseVersion(result.stdout.trim());
    if (version !== null) {
      return { version };
    }
  }
  if (await isOnline()) {
    return { version: null };
  }
  return {
    version: null,
    warning: "could not reach the npm registry; treating the package as never published",
  };
}

/**
 * Whether the current npm user may publish a name that already exists on the
 * registry: a package owned by someone else would fail `npm publish` with
 * E403 only after the release was committed and tagged, so it is refused
 * up front.
 */
export async function resolveRegistryOwnership(
  name: string,
  root: string,
): Promise<RegistryOwnership> {
  const user = capture("npm", ["whoami"], { cwd: root });
  if (user.status !== 0) {
    if (await isOnline()) {
      return { owned: false, error: "not logged into npm; run npm login before releasing" };
    }
    return {
      owned: true,
      warning: "could not reach the npm registry; skipping the ownership check",
    };
  }
  const owners = capture("npm", ["owner", "ls", name], { cwd: root });
  if (owners.status !== 0) {
    if (await isOnline()) {
      return {
        owned: false,
        error: `could not read the owners of "${name}" on the npm registry`,
      };
    }
    return {
      owned: true,
      warning: "could not reach the npm registry; skipping the ownership check",
    };
  }
  const listed = owners.stdout
    .split("\n")
    .map((line) => line.split("<")[0])
    .map((owner) => (owner ?? "").trim().toLowerCase())
    .filter((owner) => owner !== "");
  return { owned: listed.includes(user.stdout.trim().toLowerCase()) };
}

/** Fails unless `npm audit` exits cleanly. */
export async function npmAudit(root: string, streams: Streams = processStreams): Promise<void> {
  const code = await runAttached("npm", ["audit"], { cwd: root, streams });
  if (code !== 0) {
    throw new Error("npm audit reported problems");
  }
}
