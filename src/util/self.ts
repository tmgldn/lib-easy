import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path/posix";
import { fileURLToPath } from "node:url";
import { ExpectedError } from "./error.ts";

export function version(): string {
  let libEasyRoot: string;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const pkgJson = join(dir, "package.json");
    if (existsSync(pkgJson)) {
      const parsed = JSON.parse(readFileSync(pkgJson, "utf8")) as { name?: string };
      if (parsed.name === "lib-easy") {
        libEasyRoot = dir;
        break;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new ExpectedError("could not locate the lib-easy package root");
    }
    dir = parent;
  }

  const pkgJson = readFileSync(join(libEasyRoot, "package.json"), "utf8");
  return (JSON.parse(pkgJson) as { version?: string }).version ?? "0.0.0";
}
