import { existsSync } from "node:fs";
import { join } from "node:path/posix";
import { pathToFileURL } from "node:url";
import type { BadgeContext, BadgeEntry, BadgeResolver } from "../../badges.config.mts";
import defaultConfig from "../../badges.config.mts";
import { ExpectedError } from "./error.ts";

export type { BadgeContext, BadgeEntry, BadgeResolver } from "../../badges.config.mts";

export interface ResolvedBadge {
  value: string;
  label: string;
  altPrefix: string;
}

const BADGE_VARIABLE_REGEX = /DYN_BADGE_([A-Z]+(?:_[A-Z]+)*)_DYN/g;
const PROJECT_CONFIG = "docs/badges.config.mts";

function normalizeEntry(
  entry: BadgeEntry,
  key: string,
): { resolve: BadgeResolver; label: string; altPrefix: string } {
  if (typeof entry === "function") {
    return { resolve: entry, label: key, altPrefix: key };
  }
  return {
    resolve: entry.resolve,
    label: entry.label ?? key,
    altPrefix: entry.alt ?? (entry.label || key),
  };
}

/** Default config merged with the project's docs/badges.config.mts (project wins). */
async function loadConfig(): Promise<Record<string, BadgeEntry>> {
  const config: Record<string, BadgeEntry> = { ...defaultConfig };
  const projectPath = join(process.cwd(), PROJECT_CONFIG);
  if (!existsSync(projectPath)) {
    return config;
  }
  let mod: { default?: unknown };
  try {
    mod = (await import(pathToFileURL(projectPath).href)) as { default?: unknown };
  } catch (error) {
    throw new ExpectedError(
      `could not load ${PROJECT_CONFIG} (native TypeScript stripping requires node ^22.18.0 || >=23.6.0): ${String(error)}`,
    );
  }
  if (typeof mod.default !== "object" || mod.default === null) {
    throw new ExpectedError(`${PROJECT_CONFIG} must default-export a map of badge resolvers`);
  }
  Object.assign(config, mod.default as Record<string, BadgeEntry>);
  return config;
}

/**
 * Resolve every DYN_BADGE_*_DYN key in README source to its value, label and
 * alt-text prefix, using the merged badge config. Throws a guided error for
 * unknown keys, failing resolvers and empty values.
 */
export async function resolveBadges(
  source: string,
  ctx: BadgeContext,
): Promise<Map<string, ResolvedBadge>> {
  const keys = new Set<string>();
  for (const match of source.matchAll(BADGE_VARIABLE_REGEX)) {
    keys.add((match[1] ?? "").toLowerCase());
  }
  const config = await loadConfig();
  const resolved = new Map<string, ResolvedBadge>();
  await Promise.all(
    [...keys].map(async (key) => {
      const entry = config[key];
      if (entry === undefined) {
        throw new ExpectedError(
          `No resolver for badge "${key}".` +
            `\nAdd it to ${PROJECT_CONFIG}, or remove DYN_BADGE_${key.toUpperCase()}_DYN from docs/SOURCE.md.`,
        );
      }
      const { resolve, label, altPrefix } = normalizeEntry(entry, key);
      let value: string;
      try {
        value = await resolve(ctx);
      } catch (error) {
        throw new ExpectedError(`badge "${key}" resolver failed: ${String(error)}`);
      }
      if (value === "") {
        throw new ExpectedError(`badge "${key}" resolved to an empty value`);
      }
      resolved.set(key, { value, label, altPrefix });
    }),
  );
  return resolved;
}
