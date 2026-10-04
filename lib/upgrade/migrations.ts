/**
 * The migration registry. A migration is a pair of async functions — one that
 * reports whether the project needs it (and can take it), one that applies it —
 * plus the lib-easy version that ships it. The registry is generated from the
 * template tree: a path templated for the first time creates the file when it
 * is missing; a path templated again adds the key paths the new template has
 * over the previous one. `init` is the seed: it runs every migration up to the
 * running version, so a fresh project and an upgraded one converge on the same
 * files. `upgrade` runs the migrations between the installed and the running
 * version; `doctor` reports them as pending.
 */

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { readJson, writeJson } from "../util/json.ts";
import { libEasyVersion } from "../util/self.ts";
import {
  defaultTemplatesRoot,
  mergeAdditions,
  type RawTemplate,
  readJsonObject,
  readTemplateTree,
  renderTemplate,
  type TemplateOptions,
  templateAdditions,
  writeTemplateFile,
} from "./templates.ts";
import { capture } from "../util/spawn.ts";

export interface Migration {
  /** The lib-easy version that ships this migration. */
  version: string;
  description: string;
  /** True when the project at root needs this migration and can take it. */
  canApply(root: string, options: TemplateOptions): Promise<boolean>;
  /** Applies the migration; returns the touched paths, relative to the root. */
  apply(root: string, options: TemplateOptions): Promise<string[]>;
}

const VERSION_NUMBER = /\d+\.\d+\.\d+/;
const JSON_FILE = /\.json$/;

/** Compares two semver strings; negative when a < b, 0 when equal, positive when a > b. */
export function compareVersions(a: string, b: string): number {
  const parse = (version: string): number[] =>
    version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [aMajor = 0, aMinor = 0, aPatch = 0] = parse(a);
  const [bMajor = 0, bMinor = 0, bPatch = 0] = parse(b);
  return aMajor - bMajor || aMinor - bMinor || aPatch - bPatch;
}

/** A create migration: writes the template file when the project lacks it. */
function createMigration(template: RawTemplate): Migration {
  return {
    version: template.version,
    description: `create ${template.path}`,
    canApply: async (root) => !existsSync(join(root, template.path)),
    apply: async (root, options) => [await writeTemplateFile(root, template, options)],
  };
}

/** Renders a JSON template; a template that does not parse refuses loudly. */
function renderedJson(template: RawTemplate, options: TemplateOptions): unknown {
  return JSON.parse(renderTemplate(template.content, options));
}

/**
 * An update migration: the same path templated again in a later version. Only
 * JSON files can update — the migration adds the key paths the new template
 * has over the previous one, without touching anything the project defines.
 */
function updateMigration(template: RawTemplate, previous: RawTemplate): Migration {
  if (!JSON_FILE.test(template.path)) {
    throw new Error(
      `templates: "${template.path}" is templated again in ${template.version}; only .json files can update`,
    );
  }
  return {
    version: template.version,
    description: `update ${template.path}`,
    canApply: async (root, options) => {
      const target = await readJsonObject(join(root, template.path));
      if (target === null) {
        // A missing or unparseable file: either the create migration writes it,
        // or the update writes the new template wholesale.
        return !existsSync(join(root, template.path));
      }
      const additions = templateAdditions(
        renderedJson(previous, options),
        renderedJson(template, options),
      );
      return additions !== null && mergeAdditions(target, additions, true);
    },
    apply: async (root, options) => {
      const path = join(root, template.path);
      const target = await readJsonObject(path);
      if (target === null) {
        return [await writeTemplateFile(root, template, options)];
      }
      const additions = templateAdditions(
        renderedJson(previous, options),
        renderedJson(template, options),
      );
      if (additions === null || !mergeAdditions(target, additions, false)) {
        return [];
      }
      await writeFile(path, `${JSON.stringify(target, null, 2)}\n`);
      return [template.path];
    },
  };
}

/** Every migration, in version then path order, generated from the template tree. */
export async function migrations(
  templatesRoot: string = defaultTemplatesRoot(),
): Promise<Migration[]> {
  const templates = await readTemplateTree(templatesRoot);
  templates.sort((a, b) => compareVersions(a.version, b.version) || (a.path < b.path ? -1 : 1));
  const registry: Migration[] = [];
  const seen = new Map<string, RawTemplate>();
  for (const template of templates) {
    const previous = seen.get(template.path);
    registry.push(
      previous === undefined ? createMigration(template) : updateMigration(template, previous),
    );
    seen.set(template.path, template);
  }
  return registry;
}

/** The migrations up to and including `version`: the chain init seeds a project with. */
export async function migrationsUpTo(
  version: string,
  templatesRoot?: string,
): Promise<Migration[]> {
  const all = await migrations(templatesRoot);
  return all.filter((migration) => compareVersions(migration.version, version) <= 0);
}

/** Migrations between the installed version and the running version, exclusive..inclusive. */
export async function pendingMigrations(
  installed: string,
  running: string,
  templatesRoot?: string,
): Promise<Migration[]> {
  const all = await migrations(templatesRoot);
  return all.filter(
    (migration) =>
      compareVersions(migration.version, installed) > 0 &&
      compareVersions(migration.version, running) <= 0,
  );
}

/** Template options for a migration run, with the tree the migrations come from. */
export interface MigrationRunOptions extends TemplateOptions {
  /** Overrides the template tree the migrations generate from. */
  templatesRoot?: string;
}

/** Applies every pending migration and returns `${version}: ${path}` notes. */
export async function runPendingMigrations(
  root: string,
  installed: string,
  running: string,
  options: MigrationRunOptions,
): Promise<string[]> {
  const notes: string[] = [];
  const pending = await pendingMigrations(installed, running, options.templatesRoot);
  for (const migration of pending) {
    if (await migration.canApply(root, options)) {
      for (const path of await migration.apply(root, options)) {
        notes.push(`${migration.version}: ${path}`);
      }
    }
  }
  return notes;
}

/**
 * Template options for an existing project: its package name when the manifest
 * carries one, the directory name otherwise.
 */
export async function projectTemplateOptions(root: string): Promise<TemplateOptions> {
  const manifest = join(root, "package.json");
  let name = basename(root);
  if (existsSync(manifest)) {
    try {
      const parsed = JSON.parse(await readFile(manifest, "utf8")) as { name?: unknown };
      if (typeof parsed.name === "string" && parsed.name !== "") {
        name = parsed.name;
      }
    } catch {
      // An unreadable manifest keeps the directory name.
    }
  }
  return {
    name,
    libEasyVersion: libEasyVersion(),
    year: new Date().getFullYear.toString(),
    usersName: capture("git", ["config", "user.name"], { cwd: root }).stdout.trim(),
    usersEmail: capture("git", ["config", "user.email"], { cwd: root }).stdout.trim(),
  };
}

/** The lib-easy version pinned in the project's dependencies, or null. */
export async function installedLibEasyVersion(root: string): Promise<string | null> {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) {
    return null;
  }
  const parsed = await readJson<{
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  }>(manifest);
  const range = parsed.devDependencies?.["lib-easy"] ?? parsed.dependencies?.["lib-easy"];
  if (range === undefined) {
    return null;
  }
  const match = VERSION_NUMBER.exec(range);
  return match === null ? null : match[0];
}

/** Rewrites the lib-easy dependency range to the given version. */
export async function updateDependencyRange(root: string, version: string): Promise<boolean> {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) {
    return false;
  }
  const parsed = await readJson<{
    devDependencies?: Record<string, string>;
    dependencies?: Record<string, string>;
  }>(manifest);
  for (const group of [parsed.devDependencies, parsed.dependencies]) {
    if (group?.["lib-easy"] !== undefined) {
      group["lib-easy"] = `^${version}`;
      await writeJson(manifest, parsed);
      return true;
    }
  }
  return false;
}
