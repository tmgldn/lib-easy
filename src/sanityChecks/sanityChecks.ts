import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path/posix";
import { createInterface } from "node:readline";
import { ExpectedError } from "../util/error.ts";
import { exec, stdoutExec } from "../util/exec.ts";
import { getDirContentsMap, readDirRecursive } from "../util/fs.ts";

export async function sanityChecks(): Promise<void> {
  const initialDirContentsMap = await getDirContentsMap(".");

  if (initialDirContentsMap.has("package.json")) {
    let data: unknown;
    try {
      data = JSON.parse(await readFile("package.json", "utf8"));
    } catch {
      // biome-ignore lint/style/useErrorCause: error cause is unambiguous
      throw new Error("package.json is not a valid JSON file.");
    }
    if (typeof data !== "object" || !data || Array.isArray(data)) {
      throw new Error("package.json data is not a regular object.");
    }
    if (
      !("devDependencies" in data) ||
      typeof data.devDependencies !== "object" ||
      !data.devDependencies ||
      Array.isArray(data.devDependencies) ||
      !("lib-easy" in data.devDependencies) ||
      typeof data.devDependencies["lib-easy"] !== "string"
    ) {
      throw new ExpectedError(
        "This directory is not a lib-easy managed repo. Create an empty lib-easy project and manually migrate.",
      );
    }
  }

  const { exitCode } = await stdoutExec("git", [
    "--no-optional-locks",
    "status",
    "--porcelain=2",
    "--branch",
  ]);
  if (exitCode) {
    await exec("git", ["init"]);
  }

  // ensures lib-easy hooks are always active
  await ensureGitHooksInstalled();
  await ensureNpmHooksInstalled();

  if (initialDirContentsMap.size === 0) {
    // one time install of boilerplate
    await addBoilerplate();
  }

  await ensureNpmInstallHasRun();
  await ensureBasicLibEasyScriptsEnabled();
}

const DEFAULT_HOOKS_DIR = ".git/hooks";
async function ensureGitHooksInstalled(): Promise<void> {
  await stdoutExec("git", ["config", "unset", "core.hooksPath"]);
  await mkdir(DEFAULT_HOOKS_DIR, { recursive: true });
  const dirContentsMap = await getDirContentsMap(DEFAULT_HOOKS_DIR);
  await Promise.all(
    ["pre-commit", "pre-push", "commit-msg"].map(async (hookName) => {
      const entry = dirContentsMap.get(hookName);
      if (entry) {
        const relativePath = `${DEFAULT_HOOKS_DIR}/${entry.name}`;
        if (!entry.isFile()) {
          await unlink(relativePath);
        }
        if (!(await readFile(relativePath, "utf8")).includes("lib-easy")) {
          await writeFile(
            relativePath,
            `#!/bin/sh\nnpm exec --quiet --offline -- lib-easy ${hookName.replace(
              /-([^-])/g,
              (_, c) => c.toUpperCase(),
            )} "$@"`,
          );
        }
      }
    }),
  );
}

async function ensureNpmHooksInstalled(): Promise<void> {
  let pkgJson: { scripts?: unknown };
  try {
    pkgJson = JSON.parse(await readFile("package.json", "utf8"));
  } catch {
    pkgJson = {};
  }
  if (
    "scripts" in pkgJson &&
    typeof pkgJson.scripts === "object" &&
    pkgJson.scripts &&
    !Array.isArray(pkgJson.scripts)
  ) {
    pkgJson.scripts = { ...pkgJson.scripts, prepublishOnly: "le prePublish" };
  } else {
    pkgJson.scripts = { prepublishOnly: "le prePublish" };
  }
  await writeFile("package.json", `${JSON.stringify(pkgJson, null, 2)}\n`);
}

async function ensureNpmInstallHasRun(): Promise<void> {
  if ((await stdoutExec("lib-easy", ["help"])).exitCode) {
    await exec("npm", ["install"]);
  }
}

const VARIABLE_REGEX = /XZ_([A-Z]+(?:_[A-Z]+)*)_ZX/g;

function ask(prompt: string): Promise<string> {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
  return new Promise((resolve) => {
    readline.question(endsWithSpace ? prompt : `${prompt} `, (answer) => {
      readline.close();
      resolve(answer.trim());
    });
  });
}

// one time boilerplate hello world project creation
async function addBoilerplate(): Promise<void> {
  const templateDir = join(import.meta.dirname, "../../template");

  const variableMap: Record<string, string> = {
    // biome-ignore lint/style/useNamingConvention: necessary. no try-catch bc previously checked
    LIB_EASY_VERSION: JSON.parse(await readFile("package.json", "utf8")).devDependencies[
      "lib-easy"
    ],
  };
  for (const variableName of [
    "PACKAGE_NAME",
    "AUTHOR_NAME",
    "AUTHOR_EMAIL",
    "AUTHOR_URL",
    "GIT_REPO_URL",
  ]) {
    let answer: string;
    do {
      // biome-ignore lint/performance/noAwaitInLoops: necessary, waiting for user input
      answer = await ask(`${variableName.replaceAll("_", " ").toLowerCase()}?\n>`);
    } while (!answer.trim());
    variableMap[variableName] = answer;
  }

  // no checks needed, just write
  const filePaths = (await readDirRecursive(templateDir)).map(
    (filePath) => [filePath, filePath.slice(templateDir.length + 1, -".template".length)] as const,
  );
  await Promise.all(
    filePaths.map(async ([from, relTo]) => {
      if (!from.endsWith(".template")) {
        throw new Error(`Expected ${from} to end in .template`);
      }
      const lastSlashIndex = relTo.lastIndexOf("/");
      if (lastSlashIndex >= 0) {
        await mkdir(relTo.slice(0, lastSlashIndex), { recursive: true });
      }
      await writeFile(
        relTo,
        (await readFile(from, "utf8")).replace(
          VARIABLE_REGEX,
          (_: string, variableName: string) => {
            const replacement = variableMap[variableName];
            if (!replacement) {
              throw new Error(`Unexpected use of XZ_${variableName}_ZX`);
            }
            return replacement;
          },
        ),
      );
    }),
  );
}

async function ensureBasicLibEasyScriptsEnabled(): Promise<void> {
  const pkgJson = JSON.parse(await readFile("package.json", "utf8"));

  // no try catch, since it has previously been checked
  const {
    test: _0,
    lint: _1,
    fix: _2,
    build: _3,
    ...rest
  }: Record<string, unknown> = pkgJson.scripts;

  const newScripts: Record<string, unknown> = {
    test: "le test",
    lint: "le lint",
    fix: "le fix",
    build: "le build",
    ...rest,
    prepublishOnly: "le prePublish",
  };

  // using mutation swaps scripts out in place, preserving the rest of the package.json keys order
  pkgJson.scripts = newScripts;

  await writeFile("package.json", `${JSON.stringify(pkgJson, null, 2)}\n`);
}
