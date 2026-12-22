export interface ChangelogCommit {
  header: string;
  semver: "major" | "minor" | "patch";
}

/** Group commits into the auto-generated changelog entry, as printed at release time. */
export function buildChangelogMarkdown(commits: ChangelogCommit[]): string {
  const majors = commits.filter(({ semver }) => semver === "major");
  const minors = commits.filter(({ semver }) => semver === "minor");
  const patches = commits.filter(({ semver }) => semver === "patch");

  return [
    majors.length > 0
      ? `### Major changes (breaking)\n\n${[...new Set(majors.map((c) => `- ${c.header}`))].join("\n")}`
      : "",
    minors.length > 0
      ? `### Feature updates\n\n${[...new Set(minors.map((c) => `- ${c.header}`))].join("\n")}`
      : "",
    patches.length > 0
      ? `### Fixes and internal changes\n\n${[...new Set(patches.filter((c) => c.header.includes(":")).map((c) => `- ${c.header}`))].join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface ChangelogPlan {
  /** New CHANGELOG.md content, or null when this version is already stamped (a retry). */
  content: string | null;
  /** The entry text for this release, for display and the GitHub release link. */
  markdown: string;
}

/**
 * Decide what a release does to CHANGELOG.md:
 * 1. top section "Unreleased" -> stamp it as the release, shipping the text verbatim
 *    (the in-advance override: edit that section anytime before publishing);
 * 2. otherwise -> prepend an auto-generated section from the commits (the default);
 * 3. top section already "v<version>" -> a previous attempt stamped it; write nothing.
 */
export function planChangelog(
  prevChangelog: string,
  version: string,
  generatedMarkdown: string,
): ChangelogPlan {
  const sections = prevChangelog.trim().split("\n## ").slice(1);
  const topTitle = sections[0]?.split("\n")[0]?.trim() ?? "";
  const topBody = (sections[0]?.split("\n").slice(1).join("\n") ?? "").trim();

  if (topTitle === "Unreleased") {
    return {
      content: renderChangelog([`v${version}\n\n${topBody}`, ...sections.slice(1)]),
      markdown: topBody,
    };
  }
  if (topTitle === `v${version}`) {
    return { content: null, markdown: topBody };
  }
  return {
    content: renderChangelog([`v${version}\n\n${generatedMarkdown}`, ...sections]),
    markdown: generatedMarkdown,
  };
}

function renderChangelog(sections: string[]): string {
  return `# Changelog\n${sections.map((section) => `\n## ${section.trim()}`).join("\n")}\n`;
}
