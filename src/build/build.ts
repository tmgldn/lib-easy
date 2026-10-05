import { existsSync, readFileSync } from "node:fs";
import { chmod, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tscBin } from "../util/bins.ts";
import { capture, tail } from "../util/spawn.ts";

export interface BuildResult {
  /** Compiled output directory, relative to the root. */
  outDir: string;
  /** Dist files the manifest names in `bin`, which the build makes executable. */
  bins: string[];
}

/** The manifest keys the build treats as the source of truth for entrypoints. */
interface Manifest {
  exports?: unknown;
  bin?: unknown;
}

const EXECUTABLE_MODE = 0o755;
const BUILD_CONFIG = "tsconfig.tmp.json";
const BUILD_OPTIONS = { noEmit: false, declaration: true, outDir: "dist", rootDir: "." };

/** Every string reachable in a manifest value: plain and conditional maps alike. */
function collectStrings(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    into.add(value);
  } else if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      collectStrings(child, into);
    }
  }
  return into;
}

/**
 * Validates one bin target against its source equivalent. Returns the
 * project-relative dist path, or the problem with the target.
 */
function resolveBin(root: string, target: string): { path: string | null; problem: string | null } {
  const normalized = target.startsWith("./") ? target.slice(2) : target;
  if (normalized.startsWith("dist/") && normalized.endsWith("js")) {
    const source = `${normalized.slice("dist/".length, -"js".length)}ts`;
    const sourcePath = join(root, source);
    if (!existsSync(sourcePath)) {
      return { path: null, problem: `bin "${target}" has no source equivalent ${source}` };
    }
    if (!readFileSync(sourcePath, "utf8").startsWith("#!")) {
      return {
        path: null,
        problem: `${source} must start with a shebang to be the "${target}" bin`,
      };
    }
    if (!existsSync(join(root, normalized))) {
      return { path: null, problem: `${normalized} is missing from the build output` };
    }
    return { path: normalized, problem: null };
  }
  return {
    path: null,
    problem: `bin "${target}" must name a dist js file compiled from a source file`,
  };
}

/**
 * Builds a lib project: ESM + .d.ts output via tsc (no CJS, no bundling).
 * The build config is generated, not passed on the command line: tsc resolves
 * tsconfig.json with --showConfig, the build merges its compilerOptions
 * overrides into that resolved config, and tsc compiles from the merged file
 * (a temporary file in the root, removed afterwards). The manifest is the
 * source of truth: every dist file `exports` and `bin` name is checked
 * against its source equivalent, and each `bin` target's source must start
 * with the shebang its compiled file runs with. The build then sets each bin
 * target executable (0o755); nothing is generated into the output — the
 * compiled entrypoint is the bin.
 */
export async function buildProject(root: string): Promise<BuildResult> {
  const buildConfig = join(root, "tsconfig.json");
  if (!existsSync(buildConfig)) {
    throw new Error("tsconfig.json not found");
  }
  const generated = join(root, BUILD_CONFIG);
  const resolved = capture(tscBin(), ["-p", buildConfig, "--showConfig"], { cwd: root });
  if (resolved.status !== 0) {
    throw new Error(
      `build failed while reading tsconfig.json:\n${tail(`${resolved.stdout}${resolved.stderr}`)}`,
    );
  }
  const config = JSON.parse(resolved.stdout) as Record<string, unknown>;
  config.compilerOptions = {
    ...(config.compilerOptions as Record<string, unknown> | undefined),
    ...BUILD_OPTIONS,
  };
  await writeFile(generated, `${JSON.stringify(config, null, 2)}\n`);
  try {
    const compile = capture(tscBin(), ["-p", BUILD_CONFIG], { cwd: root });
    if (compile.status !== 0) {
      throw new Error(
        `build failed while running tsc:\n${tail(`${compile.stdout}${compile.stderr}`)}`,
      );
    }
  } finally {
    await rm(generated, { force: true });
  }

  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<
    string,
    unknown
  >;
  const exports = collectStrings(manifest.exports);
  const bin = collectStrings(manifest.bin);

  const problems: string[] = [];
  const bins: string[] = [];
  for (const target of exports) {
    const normalized = target.startsWith("./") ? target.slice(2) : target;
    const source = `${normalized.slice("dist/".length, -"js".length)}ts`;
    if (
      normalized.startsWith("dist/") &&
      normalized.endsWith("js") &&
      !existsSync(join(root, source))
    ) {
      problems.push(`exports "${target}" has no source equivalent ${source}`);
    }
  }
  for (const target of bin) {
    const { path, problem } = resolveBin(root, target);
    if (problem !== null) {
      problems.push(problem);
    } else if (path !== null) {
      bins.push(path);
    }
  }
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }

  await Promise.all(bins.map((path) => chmod(join(root, path), EXECUTABLE_MODE)));
  return { outDir: "dist", bins };
}
