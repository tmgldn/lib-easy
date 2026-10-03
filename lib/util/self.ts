import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path of the running lib-easy package root. */
export function libEasyRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string };
      if (parsed.name === "lib-easy") {
        return dir;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error("could not locate the lib-easy package root");
    }
    dir = parent;
  }
}

/** Version of the running lib-easy package itself. */
export function libEasyVersion(): string {
  const manifest = readFileSync(join(libEasyRoot(), "package.json"), "utf8");
  return (JSON.parse(manifest) as { version?: string }).version ?? "0.0.0";
}
