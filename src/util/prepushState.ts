import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path/posix";
import { ExpectedError } from "./error.ts";
import { stdoutExec } from "./exec.ts";
import { readDirRecursive, writeFileAtomic } from "./fs.ts";

const STATE_FILE = "lib-easy-prepush.json";

interface PrepushState {
  fingerprint: string;
  head: string;
  timestamp: string;
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

async function gitDir(): Promise<string> {
  const resolved = await stdoutExec("git", ["rev-parse", "--git-dir"]);
  const dir = resolved.stdout.trim();
  if (resolved.exitCode !== 0 || dir === "") {
    throw new ExpectedError("could not locate the git directory");
  }
  return dir;
}

/**
 * Fingerprint of everything the pre-push checks depend on: HEAD, the working tree
 * state (porcelain status plus the contents of every dirty file), the dependency
 * manifests and the node version. Equal fingerprints mean the checks ran on this
 * exact state, which is what "prepush has just run" means for the release gate.
 */
export async function computeFingerprint(): Promise<{ fingerprint: string; head: string }> {
  const head = (await stdoutExec("git", ["rev-parse", "HEAD"])).stdout.trim();
  const status = (await stdoutExec("git", ["status", "--porcelain"])).stdout;
  const files: Record<string, string> = {};
  const paths = new Set<string>(["package.json", "package-lock.json"]);
  for (const line of status.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    // porcelain v1: "XY path" or "XY orig -> path"
    const path = (line.slice(3).split(" -> ").pop() ?? "").trim();
    if (path !== "") {
      paths.add(path);
    }
  }
  for (const path of paths) {
    try {
      if (path.endsWith("/")) {
        // untracked directory: hash every file within
        for (const file of await readDirRecursive(path.replace(/\/$/, ""))) {
          files[file] = sha256(await readFile(file, "utf8"));
        }
      } else {
        files[path] = sha256(await readFile(path, "utf8"));
      }
    } catch {
      files[path] = "<unreadable>";
    }
  }
  const fingerprint = sha256(JSON.stringify({ head, status, files, node: process.version }));
  return { fingerprint, head };
}

/** Record that the pre-push checks passed on the current state. Called at the end of prePush. */
export async function writePrepushState(): Promise<void> {
  const { fingerprint, head } = await computeFingerprint();
  const state: PrepushState = { fingerprint, head, timestamp: new Date().toISOString() };
  await writeFileAtomic(join(await gitDir(), STATE_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

async function readPrepushState(): Promise<PrepushState | null> {
  try {
    const parsed = JSON.parse(
      await readFile(join(await gitDir(), STATE_FILE), "utf8"),
    ) as Partial<PrepushState>;
    return typeof parsed.fingerprint === "string" ? (parsed as PrepushState) : null;
  } catch {
    return null;
  }
}

/** Block a release unless the pre-push checks verifiably ran on the current state. */
export async function assertPrepushRan(): Promise<void> {
  const stored = await readPrepushState();
  const { fingerprint } = await computeFingerprint();
  if (stored === null || stored.fingerprint !== fingerprint) {
    throw new ExpectedError(
      "pre-push checks have not run for the current state" +
        "\nrun `le prePush` or `git push` first, then re-run npm publish",
    );
  }
}
