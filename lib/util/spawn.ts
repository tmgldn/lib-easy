import { type ChildProcess, type SpawnSyncResult, spawn, spawnSync } from "node:child_process";

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdio?: "inherit" | "pipe";
}

export type { ChildProcess };

/** Runs a command synchronously and captures stdout/stderr as utf8. */
export function capture(command: string, args: string[], options?: SpawnOptions): SpawnSyncResult {
  return spawnSync(command, args, {
    cwd: options?.cwd,
    env: options?.env === undefined ? process.env : options.env,
    encoding: "utf8",
    stdio: options?.stdio === "inherit" ? "inherit" : "pipe",
  });
}

/** Runs a command with inherited stdio (interactive or long-running). */
export function runAttached(
  command: string,
  args: string[],
  options?: SpawnOptions,
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(command, args, {
      cwd: options?.cwd,
      env: options?.env === undefined ? process.env : options.env,
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code);
    });
  });
}

/** Last lines of captured output, for error messages. */
export function tail(text: string, maxLines = 20): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  if (lines.length <= maxLines) {
    return lines.join("\n");
  }
  return lines.slice(-maxLines).join("\n");
}
