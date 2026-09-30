/**
 * Release data from conventional commits, absorbing pub-time: commits since the
 * last `v#.#.#` tag are classified as major/minor/patch, and the highest
 * classification decides the version increment.
 */

import { commitMessageProblem, parseCommitMessage } from "../commit/parser.ts";
import { type GitRunner, realGit } from "../git/runner.ts";
import {
  isFirstBefore,
  nextVersion,
  parseVersion,
  type SemverIncrement,
  type Version,
  versionToString,
} from "./version.ts";

export type CommitSemver = "major" | "minor" | "patch" | "unknown";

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

/** The highest `v#.#.#` tag reachable in the repo, or null when there is none. */
export function latestVersionTag(tags: string[]): Version | null {
  let latest: Version | null = null;
  for (const tag of tags) {
    const version = parseVersion(tag.trim().replace(/^v/, ""));
    if (version === null) {
      continue;
    }
    if (latest === null || isFirstBefore(latest, version)) {
      latest = version;
    }
  }
  return latest;
}

function classify(message: string): CommitSemver {
  if (commitMessageProblem(message) !== null) {
    return "unknown";
  }
  const parsed = parseCommitMessage(message);
  if (parsed.breaking) {
    return "major";
  }
  if (parsed.type === "feat") {
    return "minor";
  }
  return "patch";
}

/** All commits since the last `v#.#.#` tag (all commits when there is no tag). */
export async function getCommitsSinceLastTag(
  root: string,
  git: GitRunner = realGit,
): Promise<ReleaseCommit[]> {
  const tags = git.capture(["tag", "--list", "v*"], root);
  if (tags.status !== 0) {
    throw new Error(`git tag failed: ${tags.stderr}`);
  }
  const latest = latestVersionTag(tags.stdout.split("\n"));
  const range = latest === null ? [] : [`v${versionToString(latest)}..HEAD`];
  const log = git.capture(["--no-pager", "log", "--pretty=format:%H%x1f%B%x1e", ...range], root);
  if (log.status !== 0) {
    throw new Error(`git log failed: ${log.stderr}`);
  }
  const commits: ReleaseCommit[] = [];
  for (const record of log.stdout.split("\x1e")) {
    const trimmed = record.trim();
    if (trimmed === "") {
      continue;
    }
    const separator = trimmed.indexOf("\x1f");
    const hash = separator === -1 ? trimmed : (trimmed.slice(0, separator) ?? "");
    const message = separator === -1 ? "" : (trimmed.slice(separator + 1) ?? "");
    const header = message.split("\n")[0] ?? message;
    commits.push({ hash, message: header, semver: classify(message) });
  }
  return commits;
}

/** Builds the release data: the classification, the increment and the next version. */
export function buildRelease(prev: Version, commits: ReleaseCommit[]): ReleaseData {
  const majors: ReleaseCommit[] = [];
  const minors: ReleaseCommit[] = [];
  const patches: ReleaseCommit[] = [];
  let increment: SemverIncrement = "patch";
  for (const commit of commits) {
    if (commit.semver === "major") {
      increment = "major";
      majors.push(commit);
    } else if (commit.semver === "minor") {
      if (increment === "patch") {
        increment = "minor";
      }
      minors.push(commit);
    } else if (commit.semver === "patch") {
      patches.push(commit);
    } else {
      patches.push({ ...commit, message: `unknown: ${commit.message}` });
    }
  }
  return { prev, next: nextVersion(prev, increment), commits, majors, minors, patches };
}

/** Renders release notes in pub-time's shape: breaking, features, other. */
export function renderReleaseMarkdown(data: ReleaseData): string {
  const sections = [
    data.majors.length > 0 ? `# Major changes (breaking)\n\n${toList(data.majors)}` : "",
    data.minors.length > 0 ? `# Feature updates\n\n${toList(data.minors)}` : "",
    data.patches.length > 0 ? `# Other commits\n\n${toList(data.patches)}` : "",
  ].filter((section) => section !== "");
  return sections.length === 0 ? "" : `${sections.join("\n\n")}\n`;
}

function toList(commits: ReleaseCommit[]): string {
  return commits
    .map((commit) => `- ${commit.message}`)
    .filter((message, index, all) => index === 0 || all[index - 1] !== message)
    .join("\n");
}
