import { readFile, writeFile } from "node:fs/promises";

export function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, jsonText(value));
}

export type JsonFile =
  | { state: "missing" }
  | { state: "invalid" }
  | { state: "value"; value: unknown };

export async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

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
