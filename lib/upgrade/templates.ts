/**
 * The template tree: every file lib-easy writes into a consumer project lives
 * under `templates/[version]/[path]`, so init (the seed migration chain) and
 * upgrade (the pending chain) share one source of truth. A path templated for
 * the first time is created as-is; a path templated again in a later version
 * must be JSON, and its migration adds the key paths the new template has over
 * the previous one — never touching keys the project already defines.
 */

import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { libEasyRoot } from "../util/self.ts";

/** Values the {{name}}, {{binName}} and {{libEasyVersion}} tokens render to. */
export interface TemplateOptions {
  /** npm package name of the project. */
  name: string;
  /** lib-easy version the templates render for (the devDependency pin). */
  libEasyVersion: string;
  /** user's name, from git config */
  usersName: string;
  /** user's email, from git config */
  usersEmail: string;
  /** year */
  year: string;
}

/** One file in the template tree, at its version and project-relative path. */
export interface RawTemplate {
  version: string;
  path: string;
  content: string;
}

const VERSION_DIR = /^\d+\.\d+\.\d+$/;
const TOKEN = /\{\{(\w+)\}\}/g;
const scopedPackagePrefix = /^@[^/]+\//;

/** The templates root of the running lib-easy package. */
export function defaultTemplatesRoot(): string {
  return join(libEasyRoot(), "templates");
}

/** Renders the {{name}}, {{binName}} and {{libEasyVersion}} template tokens. */
export function renderTemplate(content: string, options: TemplateOptions): string {
  return content.replace(TOKEN, (token, key: string) => {
    if (key === "name") {
      return options.name;
    }
    if (key === "binName") {
      return options.name.replace(scopedPackagePrefix, "");
    }
    if (key === "libEasyVersion") {
      return options.libEasyVersion;
    }
    if (key === "usersName") {
      return options.usersName;
    }
    if (key === "year") {
      return options.year;
    }
    if (key === "year") {
      return options.year;
    }
    throw new Error(`unknown template token "${token}"`);
  });
}

/**
 * Reads the template tree: every file under a `templates/[version]/` prefix,
 * with its project-relative path. Anything but a `#.#.#` directory directly
 * under the root refuses, so a misnamed template cannot silently never run.
 */
export async function readTemplateTree(root: string): Promise<RawTemplate[]> {
  if (!existsSync(root)) {
    throw new Error(`templates: no template tree at ${root}`);
  }
  const templates: RawTemplate[] = [];
  const versions = await readdir(root, { withFileTypes: true });
  for (const version of versions) {
    if (!(version.isDirectory() && VERSION_DIR.test(version.name))) {
      throw new Error(`templates: "${version.name}" is not a version directory`);
    }
    const versionRoot = join(root, version.name);
    const entries = await readdir(versionRoot, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const absolute = join(entry.parentPath, entry.name);
      templates.push({
        version: version.name,
        path: relative(versionRoot, absolute).split("\\").join("/"),
        content: await readFile(absolute, "utf8"),
      });
    }
  }
  return templates;
}

/** True for plain objects (never arrays or null). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The subtrees `next` adds over `previous`: keys (recursively) present in
 * `next` but absent in `previous`, or null when `next` adds nothing.
 */
export function templateAdditions(
  previous: unknown,
  next: unknown,
): Record<string, unknown> | null {
  if (!(isPlainObject(previous) && isPlainObject(next))) {
    return null;
  }
  let additions: Record<string, unknown> | null = null;
  for (const [key, value] of Object.entries(next)) {
    if (!(key in previous)) {
      additions = additions ?? {};
      additions[key] = value;
      continue;
    }
    const nested = templateAdditions(previous[key], value);
    if (nested !== null) {
      additions = additions ?? {};
      additions[key] = nested;
    }
  }
  return additions;
}

/**
 * Folds the additions into the target, setting only key paths the target
 * lacks; returns true when anything was set. With `dry` set, only reports.
 */
export function mergeAdditions(
  target: Record<string, unknown>,
  additions: Record<string, unknown>,
  dry: boolean,
): boolean {
  let changed = false;
  for (const [key, value] of Object.entries(additions)) {
    const current = target[key];
    if (!(key in target)) {
      if (!dry) {
        target[key] = value;
      }
      changed = true;
    } else if (isPlainObject(current) && isPlainObject(value)) {
      changed = mergeAdditions(current, value, dry) || changed;
    }
  }
  return changed;
}

/** Parses a JSON file, or null when it is missing, unreadable or not an object. */
export async function readJsonObject(path: string): Promise<Record<string, unknown> | null> {
  if (!existsSync(path)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
  return isPlainObject(parsed) ? parsed : null;
}

/** Writes a rendered template file, creating its parent directories. */
export async function writeTemplateFile(
  root: string,
  template: RawTemplate,
  options: TemplateOptions,
): Promise<string> {
  const absolute = join(root, template.path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, renderTemplate(template.content, options));
  return template.path;
}
