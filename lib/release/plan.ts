/**
 * The release plan: the published version on the registry, the commits since
 * the last tag, the next version under the conventional-commit rules, and
 * the plan display with its confirmation prompt. Planning answers with an
 * exit code when the release must be refused (or is already prepared), and
 * with the plan otherwise.
 */

import type { PackageJsonLike } from "../sync/findings.ts";
import { capture } from "../util/spawn.ts";
import {
  buildRelease,
  getCommitsSinceLastTag,
  type ReleaseData,
  renderReleaseMarkdown,
} from "./conventional.ts";
import type { PublishedVersion, RegistryOwnership } from "./registry.ts";
import {
  NEW_VERSION,
  overridesComputed,
  parseVersion,
  type Version,
  versionToString,
} from "./version.ts";

/** The release flow's single output channel. */
export type Logger = (message: string) => void;

/** The seams the release runs through, injectable so tests can simulate the whole deploy. */
export interface ReleaseDeps {
  resolvePublishedVersion: (name: string, root: string) => Promise<PublishedVersion>;
  resolveRegistryOwnership: (name: string, root: string) => Promise<RegistryOwnership>;
  audit: (root: string) => Promise<void>;
  /** Runs an npm subcommand (install, run, publish) from the project root. */
  npm: (args: readonly string[]) => Promise<number | null>;
  /** Asks the user for confirmation; resolvable with anything. */
  ask: (prompt: string) => Promise<string>;
}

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
  log: Logger,
): Awaited<ReturnType<typeof getCommitsSinceLastTag>> | number {
  try {
    return getCommitsSinceLastTag(root);
  } catch (error) {
    log(`release: ${error instanceof Error ? error.message : "git log failed"}`);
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
 * The version inference: the published version on the registry, the commits
 * since the last tag, and the next version. An exit code when the release
 * must be refused (or is already prepared); the plan otherwise.
 */
export async function inferPlan(
  root: string,
  pkg: PackageJsonLike,
  deps: ReleaseDeps,
  log: Logger,
): Promise<ReleasePlan | number> {
  const published = await deps.resolvePublishedVersion(pkg.name ?? "", root);
  if (published.warning !== undefined) {
    log(`release: ${published.warning}`);
  }
  if (published.version !== null) {
    const ownership = await deps.resolveRegistryOwnership(pkg.name ?? "", root);
    if (ownership.error !== undefined) {
      log(`release: ${ownership.error}`);
      return 1;
    }
    if (ownership.warning !== undefined) {
      log(`release: ${ownership.warning}`);
    } else if (!ownership.owned) {
      log(
        `release: "${pkg.name}" is already owned by someone else on the npm registry; pick another name`,
      );
      return 1;
    }
  }
  const commits = commitsSinceTag(root, log);
  if (typeof commits === "number") {
    return commits;
  }
  if (commits.length === 0) {
    const prepared = preparedVersion(root, pkg);
    if (prepared !== null) {
      log(`release: v${prepared} is already prepared; ready for npm publish`);
      return 0;
    }
    log("release: no new commits since the last release");
    return 1;
  }
  const prev = published.version ?? NEW_VERSION;
  const data: ReleaseData = buildRelease(prev, commits);
  return { prev, next: nextVersionOf(pkg, data), data, markdown: renderReleaseMarkdown(data) };
}

/** Prints the plan and the checklist, then asks; an exit code when declined, else null. */
export async function confirmPlan(
  plan: ReleasePlan,
  deps: ReleaseDeps,
  log: Logger,
): Promise<number | null> {
  log(`release: ${versionToString(plan.prev)} => ${plan.next}`);
  if (plan.markdown !== "") {
    log(plan.markdown.trimEnd());
  }
  log("release: final checklist:");
  for (const item of FINAL_CHECKLIST) {
    log(`release:   - ${item}`);
  }

  const answer = (await deps.ask(`release ${plan.next}? [N/y]`)).trim().toLowerCase();
  if (answer !== "y") {
    log("release: aborted");
    return 1;
  }
  return null;
}
