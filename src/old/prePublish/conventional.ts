// import { capture } from "../../util/spawn.ts";
// import { parseCommitMessage } from "../old/commit/commit.ts";
// import {
//   compareVersions,
//   nextVersion,
//   strToVersion,
//   type Version,
//   versionToStr,
// } from "../util/version.ts";

// type CommitSemver = "major" | "minor" | "patch" | "unknown";

// const VERSION_TAG_PREFIX = /^v/;

// export interface GitLogCommit {
//   hash: string;
//   message: string;
// }

// export interface ReleaseCommit {
//   hash: string;
//   message: string;
//   semver: CommitSemver;
// }

// export interface ReleaseData {
//   prev: Version;
//   next: Version;
//   commits: ReleaseCommit[];
//   majors: ReleaseCommit[];
//   minors: ReleaseCommit[];
//   patches: ReleaseCommit[];
// }

// function latestVersionTag(tags: string[]): Version | null {
//   let latest: Version | null = null;
//   for (const tag of tags) {
//     const version = strToVersion(tag.trim().replace(VERSION_TAG_PREFIX, ""));
//     if (version !== null && (latest === null || compareVersions(latest, version) < 0)) {
//       latest = version;
//     }
//   }
//   return latest;
// }

// function classify(message: string): CommitSemver {
//   const { commit, problems } = parseCommitMessage(message);
//   if (commit === null || problems.length > 0) {
//     return "unknown";
//   }
//   if (commit.breaking) {
//     return "major";
//   }
//   if (commit.type === "feat") {
//     return "minor";
//   }
//   return "patch";
// }

// export function commitsSinceLastTag(): { tag: string | null; commits: GitLogCommit[] } {
//   const tags = capture("git", ["tag", "--list", "v*"]);
//   if (tags.status !== 0) {
//     throw new Error(`git tag failed: ${tags.stderr}`);
//   }
//   const latest = latestVersionTag(tags.stdout.split("\n"));
//   const range = latest === null ? [] : [`v${versionToStr(latest)}..HEAD`];
//   const log = capture("git", ["--no-pager", "log", "--pretty=format:%H%x1f%B%x1e", ...range]);
//   if (log.status !== 0) {
//     throw new Error(`git log failed: ${log.stderr}`);
//   }
//   const commits: GitLogCommit[] = [];
//   for (const record of log.stdout.split("\x1e")) {
//     const trimmed = record.trim();
//     if (trimmed !== "") {
//       const separator = trimmed.indexOf("\x1f");
//       const hash = separator === -1 ? trimmed : trimmed.slice(0, separator);
//       const message = separator === -1 ? "" : trimmed.slice(separator + 1);
//       commits.push({ hash, message });
//     }
//   }
//   return { tag: latest === null ? null : `v${versionToStr(latest)}`, commits };
// }

// export function getCommitsSinceLastTag(): ReleaseCommit[] {
//   const { commits } = commitsSinceLastTag();
//   return commits.map(({ hash, message }) => {
//     const header = message.split("\n")[0] ?? message;
//     return { hash, message: header, semver: classify(message) };
//   });
// }

// export function buildRelease(prev: Version, commits: ReleaseCommit[]): ReleaseData {
//   const majors: ReleaseCommit[] = [];
//   const minors: ReleaseCommit[] = [];
//   const patches: ReleaseCommit[] = [];
//   let increment: "major" | "minor" | "patch" = "patch";
//   for (const commit of commits) {
//     if (commit.semver === "major") {
//       increment = "major";
//       majors.push(commit);
//     } else if (commit.semver === "minor") {
//       if (increment === "patch") {
//         increment = "minor";
//       }
//       minors.push(commit);
//     } else if (commit.semver === "patch") {
//       patches.push(commit);
//     } else {
//       patches.push({ ...commit, message: `unknown: ${commit.message}` });
//     }
//   }
//   return { prev, next: nextVersion(prev, increment), commits, majors, minors, patches };
// }

// export function renderReleaseMarkdown(data: ReleaseData): string {
//   const sections = [
//     data.majors.length > 0 ? `# Major changes (breaking)\n\n${toList(data.majors)}` : "",
//     data.minors.length > 0 ? `# Feature updates\n\n${toList(data.minors)}` : "",
//     data.patches.length > 0 ? `# Other commits\n\n${toList(data.patches)}` : "",
//   ].filter((section) => section !== "");
//   return sections.length === 0 ? "" : `${sections.join("\n\n")}\n`;
// }

// function toList(commits: ReleaseCommit[]): string {
//   return commits
//     .map((commit) => `- ${commit.message}`)
//     .filter((message, index, all) => index === 0 || all[index - 1] !== message)
//     .join("\n");
// }
