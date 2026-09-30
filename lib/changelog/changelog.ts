import { commitMessageProblem, type ParsedCommit, parseCommitMessage } from "../commit/parser.ts";
import { type GitRunner, realGit } from "../git/runner.ts";

export interface ChangelogEntry {
  commit: ParsedCommit;
  breakingReason: string | null;
}

export interface ChangelogInput {
  /** The tag the entries come after, or null when there is no tag yet. */
  tag: string | null;
  entries: ChangelogEntry[];
}

/** Collects commit messages since the last reachable tag. */
export async function collectCommitsSinceTag(
  root: string,
  git: GitRunner = realGit,
): Promise<ChangelogInput> {
  const describe = git.capture(["describe", "--tags", "--abbrev=0"], root);
  const tag = describe.status === 0 ? describe.stdout.trim() : null;
  const range = tag === null ? ["HEAD"] : [`${tag}..HEAD`];
  const log = git.capture(["log", "--pretty=format:%B%x01", ...range], root);
  if (log.status !== 0) {
    throw new Error(`git log failed: ${log.stderr}`);
  }
  const messages = log.stdout
    .split("\x01")
    .map((message) => message.trim())
    .filter((message) => message !== "");
  const entries: ChangelogEntry[] = [];
  for (const message of messages) {
    const problem = commitMessageProblem(message);
    if (problem !== null) {
      // Non-conventional commits (e.g. merges) are skipped, not fatal.
      continue;
    }
    const commit = parseCommitMessage(message);
    let breakingReason: string | null = null;
    if (commit.breaking) {
      const footer = commit.footers.find(
        (candidate) =>
          candidate.token === "BREAKING CHANGE" || candidate.token === "BREAKING-CHANGE",
      );
      breakingReason = footer === undefined ? commit.description : footer.value;
    }
    entries.push({ commit, breakingReason });
  }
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
    const before = existing.slice(0, markerIndex);
    let afterStart = markerIndex + marker.length;
    let after = existing.slice(afterStart);
    const nextHeading = after.indexOf("\n## ");
    if (nextHeading >= 0) {
      afterStart = afterStart + nextHeading;
      after = existing.slice(afterStart);
    } else {
      after = "";
    }
    if (after !== "") {
      return `${before}${heading}\n${after}`;
    }
    return `${before}${heading}\n`;
  }
  const firstLineEnd = existing.indexOf("\n");
  if (existing.startsWith("# ") && firstLineEnd >= 0) {
    const head = existing.slice(0, firstLineEnd + 1);
    const tail = existing.slice(firstLineEnd + 1).replace(/^\n+/, "");
    return `${head}\n${heading}\n\n${tail}`;
  }
  return `${heading}\n\n${existing}`;
}

/** Generates the full CHANGELOG.md content for the repo at root. */
export async function generateChangelog(root: string, git: GitRunner = realGit): Promise<string> {
  const input = await collectCommitsSinceTag(root, git);
  return composeChangelog(null, renderChangelog(input));
}
