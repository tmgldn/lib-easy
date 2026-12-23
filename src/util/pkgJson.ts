import { readFile } from "node:fs/promises";
import { writeFileAtomic } from "./fs.ts";

export function collectStrings(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    into.add(value);
  } else if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      collectStrings(child, into);
    }
  }
  return into;
}

/** Read package.json as a record; null when missing, invalid, or not an object. */
export async function readPkgJson(): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile("package.json", "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Write package.json atomically, skipping the write when the content is unchanged. */
export async function writePkgJson(pkgJson: Record<string, unknown>): Promise<boolean> {
  const content = `${JSON.stringify(pkgJson, null, 2)}\n`;
  let existing: string | null = null;
  try {
    existing = await readFile("package.json", "utf8");
  } catch {
    // no existing file; one will be created
  }
  if (existing === content) {
    return false;
  }
  await writeFileAtomic("package.json", content);
  return true;
}
