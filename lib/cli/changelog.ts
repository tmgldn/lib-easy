import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import {
  collectCommitsSinceTag,
  composeChangelog,
  renderChangelog,
} from "../changelog/changelog.ts";
import { printLine } from "../util/out.ts";

/** `lib-easy changelog`: writes CHANGELOG.md from commits since the last tag. */
export async function runCommand(_args: string[]): Promise<number> {
  const root = process.cwd();
  const input = await collectCommitsSinceTag(root);
  const section = renderChangelog(input);
  const existingPath = `${root}/CHANGELOG.md`;
  const existing = existsSync(existingPath) ? await readFile(existingPath, "utf8") : null;
  const content = composeChangelog(existing, section);
  await writeFile(existingPath, content);
  printLine(
    `changelog: updated CHANGELOG.md (${input.entries.length} commit(s) since ${input.tag ?? "the beginning"})`,
  );
  return 0;
}
