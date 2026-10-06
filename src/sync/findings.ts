import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { nodeSatisfiesRange } from "../util/npm.ts";
import {
  DEFAULT_CHECK_BUILD,
  entrypointExists,
  HOOK_NAMES,
  hasNoTs,
  hooksDir,
} from "./contract.ts";

export interface PackageJsonLike {
  name?: string;
  version?: string;
  description?: string;
  licence?: string;
  homepage?: string;
  files?: string[];
  keywords?: string[];
  engines?: { node?: string };
  scripts?: Record<string, string>;
  author?: string | { name?: string; email?: string; url?: string };
  exports?: unknown;
  license?: string;
  bin?: Record<string, string>;
}

interface SanityResult {
  errors: string[];
}

const MIN_README_LENGTH = 800;

const MIN_KEYWORDS = 7;

const MIN_DESCRIPTION_LENGTH = 10;

function fieldErrors(pkg: PackageJsonLike, readme: string | null): string[] {
  const errors: string[] = [];
  if (pkg.name === undefined) {
    errors.push("package.json should have a name");
  }
  if (pkg.files === undefined) {
    errors.push("package.json should include a files array");
  }
  if (pkg.licence === undefined || pkg.license === undefined) {
    errors.push("package.json needs a licence/license");
  }
  if (pkg.homepage === undefined) {
    errors.push("package.json should have a homepage pointed to the git repo");
  }
  if (pkg.engines?.node === undefined) {
    errors.push("package.json should specify the node version it is compatible with");
  }
  if ((pkg.description?.length ?? 0) < MIN_DESCRIPTION_LENGTH) {
    errors.push(`package.json should have a short description (${MIN_DESCRIPTION_LENGTH}+ chars)`);
  }
  if (pkg.keywords === undefined || pkg.keywords.length < MIN_KEYWORDS) {
    errors.push(`package.json should have at least ${MIN_KEYWORDS} keywords`);
  }
  if (readme === null || readme.length < MIN_README_LENGTH) {
    errors.push(`project should contain a README.md (with ${MIN_README_LENGTH}+ chars)`);
  }
  return errors;
}

function scriptErrors(pkg: PackageJsonLike): string[] {
  const errors: string[] = [];
  if (pkg.scripts?.test === undefined || pkg.scripts.test.includes("no test specified")) {
    errors.push("package.json should include a test script");
  }
  if (pkg.scripts?.build === undefined) {
    errors.push("package.json should include a build script");
  }
  if (pkg.scripts?.checkBuild === undefined) {
    errors.push('package.json should include a "checkBuild" script');
  }
  if (pkg.scripts?.prepublishOnly === undefined) {
    errors.push('package.json should include a "prepublishOnly" script');
  }
  return errors;
}

function sanityCheckPackageJson(pkg: PackageJsonLike, readme: string | null): SanityResult {
  return { errors: [...fieldErrors(pkg, readme), ...scriptErrors(pkg)] };
}

export interface Finding {
  name: string;
  ok: boolean;
  message: string;
}

function extendsInclude(value: unknown, expected: string): boolean {
  if (typeof value === "string") {
    return value === expected;
  }
  return Array.isArray(value) && value.includes(expected);
}

function configMessage(
  file: string,
  expected: string,
  json: Awaited<ReturnType<typeof readJsonFile>>,
  ok: boolean,
): string {
  if (json.state === "missing") {
    return `${file} is missing`;
  }
  if (json.state === "invalid") {
    return `${file} is not valid JSON`;
  }
  return ok ? `${file} extends ${expected}` : `${file} must extend "${expected}"`;
}

function checkBuildFinding(pkg: PackageJsonLike): Finding {
  const checkBuild = pkg.scripts?.checkBuild;
  if (checkBuild === undefined) {
    return {
      name: "checkBuild",
      ok: false,
      message: 'package.json scripts must include a project-specific "checkBuild"',
    };
  }
  if (checkBuild === "exit 1") {
    return {
      name: "checkBuild",
      ok: false,
      message: 'checkBuild is still the "exit 1" tripwire; implement a project-specific check',
    };
  }
  if (checkBuild === DEFAULT_CHECK_BUILD && !existsSync(resolve("src", "index.test.ts"))) {
    return {
      name: "checkBuild",
      ok: false,
      message:
        "checkBuild is still the boilerplate default but src/index.test.ts is gone; implement a project-specific check",
    };
  }
  return { name: "checkBuild", ok: true, message: `checkBuild runs "${checkBuild}"` };
}

const NPM_NAME_REGEX = /^(@[a-z0-9-~][a-z0-9-._~]{0,210}\/)?[a-z0-9-~][a-z0-9-._~]{0,213}$/;

function manifestFindings(pkg: PackageJsonLike, readme: string | null): Finding[] {
  const findings: Finding[] = [];
  for (const error of sanityCheckPackageJson(pkg, readme).errors) {
    findings.push({ name: "package.json", ok: false, message: error });
  }
  if (typeof pkg.name === "string") {
    const validation = NPM_NAME_REGEX.test(pkg.name)
      ? { valid: true, errors: [] }
      : { valid: false, errors: ["npm name is invalid"] };
    if (!validation.valid) {
      findings.push({
        name: "name",
        ok: false,
        message: `"${pkg.name}" is not a valid npm package name: ${validation.errors.join("; ")}`,
      });
    }
  }
  const engines = pkg.engines?.node;
  if (typeof engines === "string" && !nodeSatisfiesRange(process.versions.node, engines)) {
    findings.push({
      name: "engines.node",
      ok: false,
      message: `"${engines}" excludes the running node ${process.versions.node}`,
    });
  }
  findings.push(checkBuildFinding(pkg));
  return findings;
}

function biomeFinding(biome: Awaited<ReturnType<typeof readJsonFile>>): Finding {
  const ok =
    biome.state === "value" &&
    extendsInclude((biome.value as { extends?: unknown }).extends, "lib-easy/biome.json");
  return {
    name: "biome extends",
    ok,
    message: configMessage("biome.json", "lib-easy/biome.json", biome, ok),
  };
}

function tsconfigFinding(tsconfig: Awaited<ReturnType<typeof readJsonFile>>): Finding {
  const ok =
    tsconfig.state === "value" &&
    (tsconfig.value as { extends?: unknown }).extends === "lib-easy/tsconfig.json";
  return {
    name: "tsconfig extends",
    ok,
    message: configMessage("tsconfig.json", "lib-easy/tsconfig.json", tsconfig, ok),
  };
}

function licenceFinding(): Finding {
  const hasLicence =
    existsSync(resolve("LICENCE")) ||
    existsSync(resolve("LICENCE.txt")) ||
    existsSync(resolve("LICENCE.md"));
  let message = "LICENCE file present";
  if (!hasLicence) {
    message = "project should contain a LICENCE file";
  }
  return { name: "licence", ok: hasLicence, message };
}

function hooksFinding(): Finding {
  const dir = hooksDir();
  if (dir === null) {
    return {
      name: "git hooks",
      ok: false,
      message: "no git repository, git hooks not installed",
    };
  }
  const installed = HOOK_NAMES.every((name) => existsSync(resolve(dir, name)));
  let message = "git hooks are installed";
  if (!installed) {
    message = "git hooks are not installed";
  }
  return { name: "git hooks", ok: installed, message };
}

async function entrypointFinding(): Promise<Finding[]> {
  if (await entrypointExists()) {
    return [];
  }
  const srcPristine = await hasNoTs("src");
  const cliPristine = await hasNoTs("cli");
  if (srcPristine && cliPristine) {
    return [];
  }
  return [
    {
      name: "entrypoint",
      ok: false,
      message:
        "no entrypoint found: the layout must keep a top-level cli/*.ts or src/**/*.ts; regenerating boilerplate would hide the restructure",
    },
  ];
}

async function readJsonFile(path: string) {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { state: "missing" } as const;
  }
  try {
    return { state: "value", value: JSON.parse(text) } as const;
  } catch {
    return { state: "invalid" } as const;
  }
}

export async function configFindings(): Promise<Finding[]> {
  const findings: Finding[] = [];
  const manifest = await readJsonFile(resolve("package.json"));

  const pkg = manifest.state === "value" ? (manifest.value as PackageJsonLike) : null;
  let readme: string | null;
  try {
    readme = await readFile("README.md", "utf8");
  } catch {
    readme = null;
  }

  if (manifest.state === "missing") {
    findings.push({ name: "package.json", ok: false, message: "package.json is missing" });
  } else if (manifest.state === "invalid") {
    findings.push({ name: "package.json", ok: false, message: "package.json is not valid JSON" });
  } else if (pkg !== null) {
    findings.push(...manifestFindings(pkg, readme));
  }

  findings.push(biomeFinding(await readJsonFile(resolve("biome.json"))));
  findings.push(tsconfigFinding(await readJsonFile(resolve("tsconfig.json"))));
  findings.push(licenceFinding());
  findings.push(hooksFinding());
  findings.push(...(await entrypointFinding()));

  return findings;
}
