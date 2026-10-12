import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import { fileURLToPath } from "node:url";
import { ExpectedError } from "./error.ts";

/** Walk up from this module to find the lib-easy package root (works from src/ and dist/src/) */
export function libEasyRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkgJson = join(dir, "package.json");
    if (existsSync(pkgJson)) {
      const parsed = JSON.parse(readFileSync(pkgJson, "utf8")) as { name?: string };
      if (parsed.name === "lib-easy") {
        return dir;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new ExpectedError("could not locate the lib-easy package root");
    }
    dir = parent;
  }
}

export function version(): string {
  const pkgJson = readFileSync(join(libEasyRoot(), "package.json"), "utf8");
  return (JSON.parse(pkgJson) as { version?: string }).version ?? "0.0.0";
}
