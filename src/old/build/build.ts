// import { existsSync, readFileSync } from "node:fs";
// import { chmod, rm, writeFile } from "node:fs/promises";
// import { tscBin } from "../../util/bins.ts";
// import { capture } from "../../util/spawn.ts";

// export interface BuildResult {
//   outDir: string;
//   bins: string[];
// }

// const EXECUTABLE_MODE = 0o755;
// const BUILD_CONFIG = "tsconfig.tmp.json";
// const BUILD_OPTIONS = { noEmit: false, declaration: true, outDir: "dist", rootDir: "." };

// function collectStrings(value: unknown, into: Set<string> = new Set()): Set<string> {
//   if (typeof value === "string") {
//     into.add(value);
//   } else if (typeof value === "object" && value !== null) {
//     for (const child of Object.values(value)) {
//       collectStrings(child, into);
//     }
//   }
//   return into;
// }

// function resolveBin(target: string): { path: string | null; problem: string | null } {
//   const normalized = target.startsWith("./") ? target.slice(2) : target;
//   if (normalized.startsWith("dist/") && normalized.endsWith("js")) {
//     const source = `${normalized.slice("dist/".length, -"js".length)}ts`;
//     const sourcePath = source;
//     if (!existsSync(sourcePath)) {
//       return { path: null, problem: `bin "${target}" has no source equivalent ${source}` };
//     }
//     if (!readFileSync(sourcePath, "utf8").startsWith("#!")) {
//       return {
//         path: null,
//         problem: `${source} must start with a shebang to be the "${target}" bin`,
//       };
//     }
//     if (!existsSync(normalized)) {
//       return { path: null, problem: `${normalized} is missing from the build output` };
//     }
//     return { path: normalized, problem: null };
//   }
//   return {
//     path: null,
//     problem: `bin "${target}" must name a dist js file compiled from a source file`,
//   };
// }

// export async function buildProject(): Promise<BuildResult> {
//   const buildConfig = "tsconfig.json";
//   if (!existsSync(buildConfig)) {
//     throw new Error("tsconfig.json not found");
//   }
//   const generated = BUILD_CONFIG;
//   const resolved = capture(tscBin(), ["-p", buildConfig, "--showConfig"]);
//   if (resolved.status !== 0) {
//     throw new Error(
//       `build failed while reading tsconfig.json:\n${`${resolved.stdout}${resolved.stderr}`}`,
//     );
//   }
//   const config = JSON.parse(resolved.stdout) as Record<string, unknown>;
//   config.compilerOptions = {
//     ...(config.compilerOptions as Record<string, unknown> | undefined),
//     ...BUILD_OPTIONS,
//   };
//   await writeFile(generated, `${JSON.stringify(config, null, 2)}\n`);
//   try {
//     const compile = capture(tscBin(), ["-p", BUILD_CONFIG]);
//     if (compile.status !== 0) {
//       throw new Error(`build failed while running tsc:\n${`${compile.stdout}${compile.stderr}`}`);
//     }
//   } finally {
//     await rm(generated, { force: true });
//   }

//   const pkgJson = JSON.parse(readFileSync("package.json", "utf8")) as Record<string, unknown>;
//   const exports = collectStrings(pkgJson.exports);
//   const bin = collectStrings(pkgJson.bin);

//   const problems: string[] = [];
//   const bins: string[] = [];
//   for (const target of exports) {
//     const normalized = target.startsWith("./") ? target.slice(2) : target;
//     const source = `${normalized.slice("dist/".length, -"js".length)}ts`;
//     if (normalized.startsWith("dist/") && normalized.endsWith("js") && !existsSync(source)) {
//       problems.push(`exports "${target}" has no source equivalent ${source}`);
//     }
//   }
//   for (const target of bin) {
//     const { path, problem } = resolveBin(target);
//     if (problem !== null) {
//       problems.push(problem);
//     } else if (path !== null) {
//       bins.push(path);
//     }
//   }
//   if (problems.length > 0) {
//     throw new Error(problems.join("\n"));
//   }

//   await Promise.all(bins.map((path) => chmod(path, EXECUTABLE_MODE)));
//   return { outDir: "dist", bins };
// }
