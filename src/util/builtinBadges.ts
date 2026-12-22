import { coveragePercent, installSize } from "./measurements.ts";

export interface ResolvedBadge {
  value: string;
  label: string;
  altPrefix: string;
}

export interface BuiltinDeps {
  version: string;
  pkgJson: Record<string, unknown>;
}

/**
 * Built-in badge keys: the camelCase forms of their SCREAMING_SNAKE_CASE
 * placeholders. All built-ins are single-word, so both forms coincide.
 * Reserved — project configs may not define these.
 */
export const BUILTIN_BADGE_KEYS = [
  "npm",
  "types",
  "dependencies",
  "size",
  "licence",
  "coverage",
] as const;

function dependencyCount(pkgJson: Record<string, unknown>): number {
  const deps = pkgJson.dependencies;
  return typeof deps === "object" && deps !== null && !Array.isArray(deps)
    ? Object.keys(deps).length
    : 0;
}

/**
 * Built-in badges as ordinary internal code, not config. Labels stay
 * human-readable. Measurements are requested lazily: coverage and install size
 * are only computed when their badge key actually appears in the README source.
 */
export async function resolveBuiltinBadge(key: string, deps: BuiltinDeps): Promise<ResolvedBadge> {
  switch (key) {
    case "npm":
      return { value: `v${deps.version}`, label: "npm", altPrefix: "npm" };
    case "types":
      return { value: "typescript", label: "types", altPrefix: "types" };
    case "dependencies":
      return {
        value: String(dependencyCount(deps.pkgJson)),
        label: "dependencies",
        altPrefix: "dependencies",
      };
    case "size":
      return { value: await installSize(), label: "install size", altPrefix: "install size" };
    case "licence": {
      const licence = typeof deps.pkgJson.license === "string" ? deps.pkgJson.license : "";
      return { value: licence, label: "", altPrefix: "license" };
    }
    case "coverage":
      return { value: `${await coveragePercent()}%`, label: "coverage", altPrefix: "coverage" };
    default:
      throw new Error(`not a built-in badge key: ${key}`);
  }
}
