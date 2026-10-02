import {
  collectCommitsSinceTag,
  UNRELEASED_HEADING,
  writeChangelogSection,
} from "../changelog/changelog.ts";
import { printLine } from "../util/out.ts";

/** `lib-easy changelog`: writes CHANGELOG.md from commits since the last tag. */
export async function runCommand(_args: string[]): Promise<number> {
  const root = process.cwd();
  const input = await collectCommitsSinceTag(root);
  await writeChangelogSection(root, UNRELEASED_HEADING);
  printLine(
    `changelog: updated CHANGELOG.md (${input.entries.length} commit(s) since ${input.tag ?? "the beginning"})`,
  );
  return 0;
}
