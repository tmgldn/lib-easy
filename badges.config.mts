/**
 * Default badge resolvers shipped with lib-easy. Projects override or extend these
 * in docs/badges.config.mts (project entries win on key collision).
 *
 * Resolvers receive a context with the values lib-easy already measures per
 * generation, and return the badge value (a string or a promise of one). Entries
 * may also be objects with optional `label` (defaults to the key) and `alt`
 * (alt-text prefix, defaults to label || key) fields. Keep this file
 * erasable-syntax-only TypeScript: it is loaded with node's native type stripping.
 */

export interface BadgeContext {
  pkgJson: Record<string, unknown>;
  version: string;
  coveragePercent: number;
  packageSize: string;
}

export type BadgeResolver = (ctx: BadgeContext) => string | Promise<string>;

export type BadgeEntry = BadgeResolver | { resolve: BadgeResolver; label?: string; alt?: string };

function dependencyCount(ctx: BadgeContext): number {
  const deps = ctx.pkgJson.dependencies;
  return typeof deps === "object" && deps !== null && !Array.isArray(deps)
    ? Object.keys(deps).length
    : 0;
}

export default {
  npm: (ctx: BadgeContext) => `v${ctx.version}`,
  types: () => "typescript",
  dependencies: (ctx: BadgeContext) => String(dependencyCount(ctx)),
  size: {
    resolve: (ctx: BadgeContext) => ctx.packageSize,
    label: "install size",
  },
  licence: {
    resolve: (ctx: BadgeContext) => String(ctx.pkgJson.license ?? ""),
    label: "",
    alt: "license",
  },
  coverage: (ctx: BadgeContext) => `${ctx.coveragePercent}%`,
} satisfies Record<string, BadgeEntry>;
