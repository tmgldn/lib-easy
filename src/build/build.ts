import { existsSync } from "node:fs";
import { chmod, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path/posix";
import { ExpectedError } from "../util/error.ts";
import { exec, readExec } from "../util/exec.ts";
import { collectStrings } from "../util/pkgJson.ts";

const EXECUTABLE_MODE = 0o755;
const BUILD_CONFIG = "tsconfig.tmp.json";
const BUILD_OPTIONS = { noEmit: false, declaration: true, outDir: "dist" };

async function runOptionalScript(name: "build-post" | "build-check"): Promise<void> {
  const pkgJson = JSON.parse(await readFile("package.json", "utf8")) as {
    scripts?: Record<string, unknown>;
  };
  if (typeof pkgJson.scripts?.[name] === "string") {
    // Node runs only the named script, without npm's automatic pre/post lifecycle.
    await exec("node", ["--run", name]);
  }
}

async function resolveBin(target: string, rootDir: string): Promise<void> {
  const normalised = join(target);
  if (!normalised.startsWith("dist/")) {
    throw new ExpectedError(`package.json bin value of ${target} should start with dist/`);
  }
  if (!normalised.endsWith("js")) {
    throw new ExpectedError(`package.json bin value of ${target} should be a js file`);
  }

  const impliedSource = join(rootDir, `${normalised.slice("dist/".length, -"js".length)}ts`);
  if (!existsSync(impliedSource)) {
    throw new ExpectedError(`bin "${target}" has no source equivalent ${impliedSource}`);
  }
  if (!(await readFile(impliedSource, "utf8")).startsWith("#!")) {
    throw new ExpectedError(`${impliedSource} must start with a #! line, as "${target}" bin`);
  }
  if (!existsSync(normalised)) {
    throw new ExpectedError(`${normalised} is missing from the build output`);
  }
}

export async function build(): Promise<void> {
  // projects with hand-tuned build configs (like lib-easy itself) get priority
  const buildConfig = ["tsconfig.build.json", "tsconfig.json"].find((path) => existsSync(path));
  if (buildConfig === undefined) {
    throw new ExpectedError("tsconfig.json not found");
  }
  const resolved = await readExec("tsc", ["-p", buildConfig, "--showConfig"]);
  if (resolved.exitCode !== 0) {
    throw new ExpectedError(`Error in ${buildConfig}`, resolved.output);
  }
  const config = JSON.parse(
    resolved.output
      .filter(([type]) => type === "stdout")
      .map(([, str]) => str)
      .join(""),
  ) as Record<string, unknown>;
  const compilerOptions: Record<string, unknown> = {
    ...(config.compilerOptions as Record<string, unknown> | undefined),
    ...BUILD_OPTIONS,
  };
  config.compilerOptions = compilerOptions;
  const rootDir =
    typeof compilerOptions.rootDir === "string" && compilerOptions.rootDir !== ""
      ? compilerOptions.rootDir
      : ".";
  await writeFile(BUILD_CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  // clean the output directory so removed sources cannot leave stale files that get packed
  await rm(BUILD_OPTIONS.outDir, { recursive: true, force: true });
  try {
    await exec("tsc", ["-p", BUILD_CONFIG]);
    // Additional producers run immediately after compilation and before all build checks.
    await runOptionalScript("build-post");
  } catch (error) {
    await rm(BUILD_CONFIG, { force: true });
    throw error;
  }
  await rm(BUILD_CONFIG, { force: true });

  const pkgJson = JSON.parse(await readFile("package.json", "utf8")) as Record<string, unknown>;

  for (const target of collectStrings(pkgJson.exports)) {
    const normalised = join(target);
    if (normalised.startsWith("dist/") && normalised.endsWith("js") && !existsSync(normalised)) {
      throw new ExpectedError(`${normalised} is missing from the build output`);
    }
  }

  await Promise.all(
    [...collectStrings(pkgJson.bin)].map(async (target) => {
      await resolveBin(target, rootDir);
      await chmod(target, EXECUTABLE_MODE);
    }),
  );

  // Project-specific checks run after the complete build has been validated.
  await runOptionalScript("build-check");
}
