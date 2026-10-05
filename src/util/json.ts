import { readFile, writeFile } from "node:fs/promises";

/** Serialises a value as two-space-indented JSON with a trailing newline. */
export function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Reads and parses a JSON file. */
export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

/** Writes a value as two-space-indented JSON with a trailing newline. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, jsonText(value));
}

/** A JSON file read as one of its three states: missing, invalid, or parsed. */
export type JsonFile =
  | { state: "missing" }
  | { state: "invalid" }
  | { state: "value"; value: unknown };

/** Reads a text file, or null when it does not exist or cannot be read. */
export async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

/** Reads a JSON file as its state, so invalid JSON is distinguishable from a missing file. */
export async function readJsonFile(path: string): Promise<JsonFile> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return { state: "missing" };
  }
  try {
    return { state: "value", value: JSON.parse(text) };
  } catch {
    return { state: "invalid" };
  }
}
