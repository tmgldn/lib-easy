import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ParsedCommit, parseCommitMessage } from "../commit/commit.ts";
import { commitsSinceLastTag } from "../release/conventional.ts";

export interface ChangelogEntry {
  commit: ParsedCommit;
  breakingReason: string | null;
}

export interface ChangelogInput {
  /** The tag the entries come after, or null when there is no tag yet. */
  tag: string | null;
  entries: ChangelogEntry[];
}

/** The changelog entry a commit message yields, or null when it is not conventional. */
function entryOf(message: string): ChangelogEntry | null {
  const { commit, problems } = parseCommitMessage(message);
  // Non-conventional commits (e.g. merges) are skipped, not fatal.
  if (commit === null || problems.length > 0) {
    return null;
  }
  let breakingReason: string | null = null;
  if (commit.breaking) {
    const footer = commit.footers.find(
      (candidate) => candidate.token === "BREAKING CHANGE" || candidate.token === "BREAKING-CHANGE",
    );
    breakingReason = footer === undefined ? commit.description : footer.value;
  }
  return { commit, breakingReason };
}

/** Collects conventional commits since the last `v#.#.#` tag. */
export function collectCommitsSinceTag(root: string): ChangelogInput {
  const { tag, commits } = commitsSinceLastTag(root);
  const entries = commits
    .map(({ message }) => entryOf(message))
    .filter((entry): entry is ChangelogEntry => entry !== null);
  return { tag, entries };
}

function scoped(commit: ParsedCommit): string {
  if (commit.scope === null) {
    return commit.description;
  }
  return `**${commit.scope}:** ${commit.description}`;
}

/** Renders the unreleased section body from conventional commits. */
export function renderChangelog(input: ChangelogInput): string {
  const features: string[] = [];
  const fixes: string[] = [];
  const breaking: string[] = [];
  for (const { commit, breakingReason } of input.entries) {
    const line = scoped(commit);
    if (commit.type === "feat") {
      features.push(`- ${line}`);
    }
    if (commit.type === "fix") {
      fixes.push(`- ${line}`);
    }
    if (commit.breaking && breakingReason !== null) {
      breaking.push(`- ${line}: ${breakingReason}`);
    }
  }
  const sections: string[] = [];
  if (features.length > 0) {
    sections.push(`### Features\n\n${features.join("\n")}`);
  }
  if (fixes.length > 0) {
    sections.push(`### Bug Fixes\n\n${fixes.join("\n")}`);
  }
  if (breaking.length > 0) {
    sections.push(`### Breaking Changes\n\n${breaking.join("\n")}`);
  }
  return sections.join("\n\n");
}

export const UNRELEASED_HEADING = "## Unreleased";

const leadingBlankLines = /^\n+/;

/** Composes the full CHANGELOG.md content, preserving older sections. */
export function composeChangelog(
  existing: string | null,
  section: string,
  headingTitle: string = UNRELEASED_HEADING,
): string {
  const heading = section === "" ? headingTitle : `${headingTitle}\n\n${section}`;
  if (existing === null) {
    return `# Changelog\n\n${heading}\n`;
  }
  const marker = `${headingTitle}\n`;
  const markerIndex = existing.indexOf(marker);
  if (markerIndex >= 0) {
    // Replace the old section, up to the next "## " heading (or the end).
    const before = existing.slice(0, markerIndex);
    const nextHeading = existing.indexOf("\n## ", markerIndex + marker.length);
    const after = nextHeading >= 0 ? existing.slice(nextHeading) : "";
    return `${before}${heading}\n${after}`;
  }
  const firstLineEnd = existing.indexOf("\n");
  if (existing.startsWith("# ") && firstLineEnd >= 0) {
    const head = existing.slice(0, firstLineEnd + 1);
    const tail = existing.slice(firstLineEnd + 1).replace(leadingBlankLines, "");
    return `${head}\n${heading}\n\n${tail}`;
  }
  return `${heading}\n\n${existing}`;
}

/** Updates (or creates) the CHANGELOG.md section for the given heading. */
export async function writeChangelogSection(root: string, heading: string): Promise<void> {
  const input = collectCommitsSinceTag(root);
  const changelogPath = join(root, "CHANGELOG.md");
  const existing = existsSync(changelogPath) ? await readFile(changelogPath, "utf8") : null;
  await writeFile(changelogPath, composeChangelog(existing, renderChangelog(input), heading));
}
