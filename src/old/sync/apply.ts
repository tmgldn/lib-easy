import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path/posix";
import { capture } from "../../util/spawn.ts";
import {
  biomeJson,
  getHooksDir,
  gitignoreText,
  HOOK_NAMES,
  hasNoTs,
  hookLauncher,
  SRC_SEEDS,
  tsconfigJson,
} from "./contract.ts";

type ApplyAction = "created" | "updated" | "kept";

export interface EntryOutcome {
  action: ApplyAction;
  /** Report target: a project-relative path or a package.json key path. */
  target: string;
  /** What differs, for the report sync prints when it does not write. */
  reason?: string;
}

async function writeOwnedFile(
  path: string,
  content: string,
  target: string,
): Promise<EntryOutcome> {
  let existing: string | null;
  try {
    existing = await readFile(path, "utf8");
  } catch {
    existing = null;
  }

  if (existing === content) {
    return { action: "kept", target };
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  await chmod(path, "755");
  return {
    action: existing === null ? "created" : "updated",
    target,
    reason: existing === null ? "missing" : "content differs from what lib-easy generates",
  };
}

async function createIfMissing(path: string, content: string): Promise<EntryOutcome> {
  if (existsSync(path)) {
    return { action: "kept", target: path };
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
  return { action: "created", target: path, reason: "missing" };
}

export async function applyContract() {
  if (capture("git", ["rev-parse", "--git-dir"]).status) {
    const result = capture("git", ["init", "-b", "main"]);
    if (result.status !== 0) {
      throw new Error(`could not create a git repository: ${result.stderr.trim()}`);
    }
  }
  const hooksDir = getHooksDir();

  const outcomes: EntryOutcome[] = [
    ...(hooksDir
      ? await Promise.all(
          HOOK_NAMES.map((hook) =>
            writeOwnedFile(resolve(hooksDir, hook), hookLauncher(hook), `${hooksDir}/${hook}`),
          ),
        )
      : []),
    ...(await Promise.all(
      [
        { path: "tsconfig.json", content: tsconfigJson() },
        { path: "biome.json", content: biomeJson() },
        { path: ".gitignore", content: gitignoreText() },
      ].map((file) => createIfMissing(file.path, file.content)),
    )),
    ...(await Promise.all(
      ((await hasNoTs("src")) ? SRC_SEEDS : []).map((seed) =>
        createIfMissing(seed.path, seed.content),
      ),
    )),
  ];

  return outcomes;
}
