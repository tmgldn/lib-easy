import { type ChildProcess, spawn, spawnSync } from "node:child_process";

export interface CapturedResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
}

function childEnv(options?: SpawnOptions): NodeJS.ProcessEnv | Record<string, string | undefined> {
  // biome-ignore lint/style/noProcessEnv: children inherit the parent environment by design
  return options?.env ?? process.env;
}

export function capture(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): CapturedResult {
  const result = spawnSync(command, args, {
    cwd: options?.cwd,
    env: childEnv(options),
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

function attach(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      resolve(code);
    });
  });
}

export function runAttached(
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
): Promise<number | null> {
  return attach(
    spawn(command, args, { cwd: options?.cwd, env: childEnv(options), stdio: "inherit" }),
  );
}

export function tail(text: string, maxLines = 20): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.slice(-maxLines).join("\n");
}
