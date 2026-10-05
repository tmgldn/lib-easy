/**
 * The release plan: the published version on the registry, the commits since
 * the last tag, the next version under the conventional-commit rules, and
 * the plan display with its confirmation prompt. Planning answers with an
 * exit code when the release must be refused (or is already prepared), and
 * with the plan otherwise.
 */

import { createInterface } from "node:readline";
import type { PackageJsonLike } from "../sync/findings.ts";
import { capture } from "../util/spawn.ts";
import {
  buildRelease,
  getCommitsSinceLastTag,
  type ReleaseData,
  renderReleaseMarkdown,
} from "./conventional.ts";
import { resolvePublishedVersion, resolveRegistryOwnership } from "./registry.ts";
import {
  NEW_VERSION,
  overridesComputed,
  parseVersion,
  type Version,
  versionToString,
} from "./version.ts";

/** The release plan: the version pair, the classified commits and the notes. */
export interface ReleasePlan {
  prev: Version;
  next: string;
  data: ReleaseData;
  markdown: string;
}

const FINAL_CHECKLIST = [
  "do you need to update the readme?",
  "would anything be better as a peer dependency?",
  "are the examples in the readme examples for cli/api also tests?",
];

/**
 * The version a tree already tagged as its own names: with package.json wiring
 * prepublishOnly to lib-easy, the flow re-runs inside npm publish right after
 * the release commit, so an already-tagged version is a prepared release, not
 * a refusal. Null when there is no such tag.
 */
function preparedVersion(root: string, pkg: PackageJsonLike): string | null {
  if (typeof pkg.version !== "string" || pkg.version === "") {
    return null;
  }
  const prepared = capture("git", ["tag", "--list", `v${pkg.version}`], { cwd: root });
  return prepared.status === 0 && prepared.stdout.trim() === `v${pkg.version}` ? pkg.version : null;
}

/** The commits since the last tag; an exit code when git log fails. */
function commitsSinceTag(
  root: string,
): Awaited<ReturnType<typeof getCommitsSinceLastTag>> | number {
  try {
    return getCommitsSinceLastTag(root);
  } catch (error) {
    console.log(`release: ${error instanceof Error ? error.message : "git log failed"}`);
    return 1;
  }
}

/**
 * The next version: the declared package.json version wins when it is ahead
 * of the computed one — the developer moves the channel by hand
 * (5.4.3-alpha.1 -> 5.4.3-beta.0) or cuts the final (5.4.3-rc.2 -> 5.4.3)
 * instead of taking the computed bump.
 */
function nextVersionOf(pkg: PackageJsonLike, data: ReleaseData): string {
  const declared = typeof pkg.version === "string" ? parseVersion(pkg.version) : null;
  return versionToString(
    declared !== null && overridesComputed(declared, data.next) ? declared : data.next,
  );
}

/**
 * Asks the user a question on the process stdin and resolves with the
 * trimmed answer; the prompt is written to the process stdout.
 */
function ask(prompt: string): Promise<string> {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
  return new Promise((resolve) => {
    readline.question(endsWithSpace ? prompt : `${prompt} `, (answer) => {
      readline.close();
      resolve(answer.trim());
    });
  });
}

/**
 * The version inference: the published version on the registry, the commits
 * since the last tag, and the next version. An exit code when the release
 * must be refused (or is already prepared); the plan otherwise.
 */
export async function inferPlan(root: string, pkg: PackageJsonLike): Promise<ReleasePlan | number> {
  const published = await resolvePublishedVersion(pkg.name ?? "", root);
  if (published.warning !== undefined) {
    console.log(`release: ${published.warning}`);
  }
  if (published.version !== null) {
    const ownership = await resolveRegistryOwnership(pkg.name ?? "", root);
    if (ownership.error !== undefined) {
      console.log(`release: ${ownership.error}`);
      return 1;
    }
    if (ownership.warning !== undefined) {
      console.log(`release: ${ownership.warning}`);
    } else if (!ownership.owned) {
      console.log(
        `release: "${pkg.name}" is already owned by someone else on the npm registry; pick another name`,
      );
      return 1;
    }
  }
  const commits = commitsSinceTag(root);
  if (typeof commits === "number") {
    return commits;
  }
  if (commits.length === 0) {
    const prepared = preparedVersion(root, pkg);
    if (prepared !== null) {
      console.log(`release: v${prepared} is already prepared; ready for npm publish`);
      return 0;
    }
    console.log("release: no new commits since the last release");
    return 1;
  }
  const prev = published.version ?? NEW_VERSION;
  const data: ReleaseData = buildRelease(prev, commits);
  return { prev, next: nextVersionOf(pkg, data), data, markdown: renderReleaseMarkdown(data) };
}

/** Prints the plan and the checklist, then asks; an exit code when declined, else null. */
export async function confirmPlan(plan: ReleasePlan): Promise<number | null> {
  console.log(`release: ${versionToString(plan.prev)} => ${plan.next}`);
  if (plan.markdown !== "") {
    console.log(plan.markdown.trimEnd());
  }
  console.log("release: final checklist:");
  for (const item of FINAL_CHECKLIST) {
    console.log(`release:   - ${item}`);
  }

  const answer = (await ask(`release ${plan.next}? [N/y]`)).trim().toLowerCase();
  if (answer !== "y") {
    console.log("release: aborted");
    return 1;
  }
  return null;
}
