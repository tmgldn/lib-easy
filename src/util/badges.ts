import { existsSync } from "node:fs";
import { join } from "node:path/posix";
import { pathToFileURL } from "node:url";
import {
  BUILTIN_BADGE_KEYS,
  type BuiltinDeps,
  type ResolvedBadge,
  resolveBuiltinBadge,
} from "./builtinBadges.ts";
import { ExpectedError } from "./error.ts";

/** Project badge resolvers take no arguments; import what they need themselves. */
export type BadgeResolver = () => string | Promise<string>;

export type BadgeEntry = BadgeResolver | { resolve: BadgeResolver; label?: string; alt?: string };

const BADGE_VARIABLE_REGEX = /DYN_BADGE_([A-Z]+(?:_[A-Z]+)*)_DYN/g;
const PROJECT_CONFIG = "docs/badges.config.ts";
/** lowerCamelCase letters only: exactly the keys that round-trip from placeholders. */
const CONFIG_KEY_REGEX = /^[a-z]+(?:[A-Z][a-z]+)*$/;
const BUILTIN_KEYS: readonly string[] = BUILTIN_BADGE_KEYS;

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

// Display defaults use the (camelCase) key as written; set label/alt for pretty pills.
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

/**
 * Load the project's optional docs/badges.config.ts. Custom badges only: keys
 * are camelCase, mapped from their SCREAMING_SNAKE_CASE placeholders, and the
 * built-in keys are reserved, so defining one is a loud error rather than an
 * override. A missing file means built-ins only.
 */
async function loadProjectConfig(): Promise<Record<string, BadgeEntry>> {
  const projectPath = join(process.cwd(), PROJECT_CONFIG);
  if (!existsSync(projectPath)) {
    return {};
  }
  let mod: { default?: unknown };
  try {
    mod = (await import(pathToFileURL(projectPath).href)) as { default?: unknown };
  } catch (error) {
    throw new ExpectedError(
      `could not load ${PROJECT_CONFIG} (native TypeScript stripping requires node ^22.18.0 || >=23.6.0): ${String(error)}`,
    );
  }
  if (typeof mod.default !== "object" || mod.default === null || Array.isArray(mod.default)) {
    throw new ExpectedError(`${PROJECT_CONFIG} must default-export a map of badge resolvers`);
  }
  const config = mod.default as Record<string, BadgeEntry>;
  for (const key of Object.keys(config)) {
    if (!CONFIG_KEY_REGEX.test(key)) {
      throw new ExpectedError(
        `badge key "${key}" in ${PROJECT_CONFIG} must be camelCase to match its placeholder ` +
          `(e.g. myBadge for DYN_BADGE_MY_BADGE_DYN).`,
      );
    }
    if (BUILTIN_KEYS.includes(key)) {
      throw new ExpectedError(
        `badge "${key}" is built in and cannot be redefined in ${PROJECT_CONFIG}.` +
          `\nReserved built-in keys: ${BUILTIN_KEYS.join(", ")}.`,
      );
    }
  }
  return config;
}

/**
 * Resolve every DYN_BADGE_*_DYN key in README source to its value, label and
 * alt-text prefix. Placeholder captures are mapped to camelCase keys, which
 * match project config keys and derive filenames and display defaults.
 * Built-in keys resolve from lib-easy's internal definitions, measuring lazily
 * only when present; other keys come from the project config. Throws guided
 * errors for unknown keys, reserved keys, failing resolvers and empty values.
 */
export async function resolveBadges(
  source: string,
  deps: BuiltinDeps,
): Promise<Map<string, ResolvedBadge>> {
  const keys = new Set<string>();
  for (const match of source.matchAll(BADGE_VARIABLE_REGEX)) {
    keys.add(toCamelCase(match[1] ?? ""));
  }
  const projectConfig = await loadProjectConfig();
  const resolved = new Map<string, ResolvedBadge>();
  await Promise.all(
    [...keys].map(async (key) => {
      let badge: ResolvedBadge;
      if (BUILTIN_KEYS.includes(key)) {
        badge = await resolveBuiltinBadge(key, deps);
      } else {
        const entry = projectConfig[key];
        if (entry === undefined) {
          throw new ExpectedError(
            `No resolver for badge "${key}".` +
              `\nAdd it to ${PROJECT_CONFIG}, or remove DYN_BADGE_${toScreamingSnake(key)}_DYN from docs/SOURCE.md.`,
          );
        }
        const { resolve, label, altPrefix } = normalizeEntry(entry, key);
        let value: string;
        try {
          value = await resolve();
        } catch (error) {
          throw new ExpectedError(`badge "${key}" resolver failed: ${String(error)}`);
        }
        badge = { value, label, altPrefix };
      }
      if (badge.value === "") {
        throw new ExpectedError(`badge "${key}" resolved to an empty value`);
      }
      resolved.set(key, badge);
    }),
  );
  return resolved;
}
