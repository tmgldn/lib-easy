import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { type ParsedCommit, parseCommitMessage } from "../commit/commit.ts";
import { ExpectedError } from "../util/error.ts";
import { readExec } from "../util/exec.ts";
import { compareVersions, strToVersion, type Version, versionToStr } from "../util/version.ts";

type CommitSemver = "major" | "minor" | "patch" | "unknown";

const VERSION_TAG_PREFIX = /^v/;

export interface GitLogCommit {
  hash: string;
  message: string;
}

export interface ReleaseCommit {
  hash: string;
  message: string;
  semver: CommitSemver;
}

export interface ReleaseData {
  prev: Version;
  next: Version;
  commits: ReleaseCommit[];
  majors: ReleaseCommit[];
  minors: ReleaseCommit[];
  patches: ReleaseCommit[];
}

function latestVersionTag(tags: string[]): Version | null {
  let latest: Version | null = null;
  for (const tag of tags) {
    const version = strToVersion(tag.trim().replace(VERSION_TAG_PREFIX, ""));
    if (version !== null && (latest === null || compareVersions(latest, version) < 0)) {
      latest = version;
    }
  }
  return latest;
}
export async function commitsSinceLastTag(): Promise<{
  tag: string | null;
  commits: GitLogCommit[];
}> {
  const tags = await readExec("git", ["tag", "--list", "v*"]);
  if (tags.exitCode !== 0) {
    throw new ExpectedError("Git tag failed", tags.output);
  }
  const latest = latestVersionTag(
    tags.output
      .filter(([type]) => type === "stdout")
      .map(([, stdout]) => stdout)
      .join("")
      .split("\n"),
  );
  const range = latest === null ? [] : [`v${versionToStr(latest)}..HEAD`];
  const log = await readExec("git", [
    "--no-pager",
    "log",
    "--pretty=format:%H%x1f%B%x1e",
    ...range,
  ]);
  if (log.exitCode !== 0) {
    throw new ExpectedError("Git log failed", log.output);
  }
  const commits: GitLogCommit[] = [];
  for (const record of log.output
    .filter(([type]) => type === "stdout")
    .map(([, stdout]) => stdout)
    .join("")
    .split("\x1e")) {
    const trimmed = record.trim();
    if (trimmed !== "") {
      const separator = trimmed.indexOf("\x1f");
      const hash = separator === -1 ? trimmed : trimmed.slice(0, separator);
      const message = separator === -1 ? "" : trimmed.slice(separator + 1);
      commits.push({ hash, message });
    }
  }
  return { tag: latest === null ? null : `v${versionToStr(latest)}`, commits };
}

interface ChangelogEntry {
  commit: ParsedCommit;
  breakingReason: string | null;
}

interface ChangelogInput {
  /** The tag the entries come after, or null when there is no tag yet. */
  tag: string | null;
  entries: ChangelogEntry[];
}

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

async function collectCommitsSinceTag(): Promise<ChangelogInput> {
  const { tag, commits } = await commitsSinceLastTag();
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

function renderChangelog(input: ChangelogInput): string {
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
    if (commit.breaking) {
      breaking.push(`- ${line}${breakingReason ? `: ${breakingReason}` : ""}`);
    }
  }
  const sections: string[] = [];
  if (breaking.length > 0) {
    sections.push(`### Breaking Changes\n\n${breaking.join("\n")}`);
  }
  if (features.length > 0) {
    sections.push(`### Features\n\n${features.join("\n")}`);
  }
  if (fixes.length > 0) {
    sections.push(`### Bug Fixes\n\n${fixes.join("\n")}`);
  }
  return sections.join("\n\n");
}

const UNRELEASED_HEADING = "## Unreleased";

const leadingBlankLines = /^\n+/;

function composeChangelog(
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

export async function writeChangelogSection(heading: string): Promise<void> {
  const input = await collectCommitsSinceTag();
  const changelogPath = "CHANGELOG.md";
  const existing = existsSync(changelogPath) ? await readFile(changelogPath, "utf8") : null;
  await writeFile(changelogPath, composeChangelog(existing, renderChangelog(input), heading));
}
