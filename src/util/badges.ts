import { existsSync } from "node:fs";
import { join } from "node:path/posix";
import { pathToFileURL } from "node:url";
import { ExpectedError } from "./error.ts";

/** Project badge resolvers take no arguments; import what they need themselves. */
export type BadgeResolver = () => string | Promise<string>;
export type BadgeColour = string | ((value: string) => string);

export type BadgeEntry =
  | BadgeResolver
  | {
      resolve: BadgeResolver;
      label?: string;
      alt?: string;
      colour?: BadgeColour;
    };

export interface ResolvedBadge {
  value: string;
  label: string;
  altPrefix: string;
  colour?: string;
}

export const BADGE_CONFIG_PATH = "docs/badges.config.mts";
const BADGE_VARIABLE_REGEX = /DYN_BADGE_([A-Z]+(?:_[A-Z]+)*)_DYN/g;
/** lowerCamelCase letters only: exactly the keys that round-trip from placeholders. */
const CONFIG_KEY_REGEX = /^[a-z]+(?:[A-Z][a-z]+)*$/;

/** SCREAMING_SNAKE_CASE placeholder capture → camelCase key (NPM → npm, LICENCE_NAME → licenceName). */
export function toCamelCase(key: string): string {
  const [first, ...rest] = key.toLowerCase().split("_");
  return [first ?? "", ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1))].join(
    "",
  );
}

/** camelCase key → SCREAMING_SNAKE_CASE placeholder form, for messages (licenceName → LICENCE_NAME). */
export function toScreamingSnake(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase();
}

interface NormalizedEntry {
  resolve: BadgeResolver;
  label: string;
  altPrefix: string;
  colour?: BadgeColour;
}

// Display defaults use the (camelCase) key as written; set label/alt for pretty pills.
function normalizeEntry(entry: BadgeEntry, key: string): NormalizedEntry {
  if (typeof entry === "function") {
    return { resolve: entry, label: key, altPrefix: key };
  }
  return {
    resolve: entry.resolve,
    label: entry.label ?? key,
    altPrefix: entry.alt ?? (entry.label || key),
    ...(entry.colour === undefined ? {} : { colour: entry.colour }),
  };
}

/** Load the project's badge definitions. Lib-easy has no built-in badge keys or resolvers. */
async function loadProjectConfig(): Promise<Record<string, BadgeEntry>> {
  const projectPath = join(process.cwd(), BADGE_CONFIG_PATH);
  if (!existsSync(projectPath)) {
    return {};
  }
  let mod: { default?: unknown };
  try {
    mod = (await import(pathToFileURL(projectPath).href)) as { default?: unknown };
  } catch (error) {
    throw new ExpectedError(
      `could not load ${BADGE_CONFIG_PATH} (native TypeScript stripping requires node ^22.18.0 || >=23.6.0): ${String(error)}`,
    );
  }
  if (typeof mod.default !== "object" || mod.default === null || Array.isArray(mod.default)) {
    throw new ExpectedError(`${BADGE_CONFIG_PATH} must default-export a map of badge resolvers`);
  }
  const config = mod.default as Record<string, BadgeEntry>;
  for (const key of Object.keys(config)) {
    if (!CONFIG_KEY_REGEX.test(key)) {
      throw new ExpectedError(
        `badge key "${key}" in ${BADGE_CONFIG_PATH} must be camelCase to match its placeholder ` +
          `(e.g. myBadge for DYN_BADGE_MY_BADGE_DYN).`,
      );
    }
  }
  return config;
}

/**
 * Resolve every DYN_BADGE_*_DYN key exclusively from the project's config.
 * Placeholder captures map to camelCase keys, which also derive filenames and display
 * defaults. Throws guided errors for missing configs, unknown keys, failing resolvers
 * and empty values.
 */
export async function resolveBadges(source: string): Promise<Map<string, ResolvedBadge>> {
  const keys = new Set<string>();
  for (const match of source.matchAll(BADGE_VARIABLE_REGEX)) {
    keys.add(toCamelCase(match[1] ?? ""));
  }
  const projectConfig = await loadProjectConfig();
  const resolved = new Map<string, ResolvedBadge>();
  await Promise.all(
    [...keys].map(async (key) => {
      const entry = projectConfig[key];
      if (entry === undefined) {
        throw new ExpectedError(
          `No resolver for badge "${key}".` +
            `\nAdd it to ${BADGE_CONFIG_PATH}, or remove DYN_BADGE_${toScreamingSnake(key)}_DYN from docs/SOURCE.md.`,
        );
      }
      const { resolve, label, altPrefix, colour } = normalizeEntry(entry, key);
      let badge: ResolvedBadge;
      try {
        const value = await resolve();
        const resolvedColour = typeof colour === "function" ? colour(value) : colour;
        badge = {
          value,
          label,
          altPrefix,
          ...(resolvedColour === undefined ? {} : { colour: resolvedColour }),
        };
      } catch (error) {
        throw new ExpectedError(`badge "${key}" resolver failed: ${String(error)}`);
      }
      if (badge.value === "") {
        throw new ExpectedError(`badge "${key}" resolved to an empty value`);
      }
      resolved.set(key, badge);
    }),
  );
  return resolved;
}
