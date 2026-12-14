/** biome-ignore-all lint/style/noExcessiveLinesPerFile: prePublish is a single sequential release flow */
import { lookup } from "node:dns/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path/posix";
import { parseCommitMessage } from "../commit/commit.ts";
import { ask } from "../util/ask.ts";
import { getSmartBadgeSvg } from "../util/badge.ts";
import { ExpectedError } from "../util/error.ts";
import { exec, readExec, stdoutExec } from "../util/exec.ts";
import { readDirRecursive } from "../util/fs.ts";
import { readGitStatus } from "../util/git.ts";
import { collectStrings } from "../util/pkgJson.ts";
import { libEasyRoot } from "../util/self.ts";
import {
  compareVersions,
  getNextVersion,
  strToVersion,
  type Version,
  versionToStr,
} from "../util/version.ts";

const REPORTER_PATH = join(libEasyRoot(), "reporter.js");
const CODE_BLOCK_REGEX = /```(?:[jt]s|(?:java|type)script)\n([\s\S]*?)\n```/;
const BADGE_IMAGE_REGEX =
  /<img [^>]*src="(?:[^"]*badge$\.[^"]*|[^"]*\.svg)"|<img [^>]*src='(?:[^']*badge\.[^']*|[^']*\.svg)'|!\[[^\]]*\]\((?:[^)]*badge\.[^)]*|[^)]*\.svg)\)|XZX_BADGE_[A-Z]+_ZXZ/g;
const WEAK_DEP_VERSION_REGEX = /\*|x|latest|>=?/;
const GIT_REPO_REGEX = /^git\+https:\/\/.*\.git$/;
const README_VARIABLE_REGEX = /XZX_([A-Z]+(?:_[A-Z]+)*)_ZXZ/g;
const MIN_COVERAGE = 70;
const MIN_KEYWORDS = 7;
const MIN_BADGES = 4;
const MIN_TEST_BYTES = 400;

export async function prePublish(): Promise<void> {
  try {
    await lookup("registry.npmjs.org");
  } catch {
    throw new ExpectedError("must be online to publish");
  }

  const status = await readGitStatus();
  if (status.branch !== "main") {
    throw new ExpectedError(`can only release from main (currently on "${status.branch}")`);
  }
  if (!status.isClean) {
    throw new ExpectedError("can only release if local has no uncommitted files");
  }
  if (status.remotes.length === 0) {
    throw new ExpectedError("no git remote configured; add one before releasing");
  }
  if (status.upstream === null) {
    throw new ExpectedError("main must track origin/main");
  }
  if (status.ahead !== 0 || status.behind !== 0) {
    throw new ExpectedError("local is not level with remote; push or pull first");
  }
  const fetch = await readExec("git", ["fetch", "--all", "--prune"]);
  if (fetch.exitCode) {
    throw new ExpectedError("git fetch failed", fetch.output);
  }

  const npmInstall = await readExec("npm", ["install"]);
  if (npmInstall.exitCode) {
    throw new ExpectedError("npm install failed", npmInstall.output);
  }

  const audit = await readExec("npm", ["audit"]);
  if (audit.exitCode) {
    throw new ExpectedError("npm audit reported problems", audit.output);
  }

  const pkgJson: Record<string, unknown> = JSON.parse(await readFile("package.json", "utf8"));
  const pkgJsonVersion = typeof pkgJson.version === "string" ? strToVersion(pkgJson.version) : null;
  if (pkgJsonVersion === null) {
    throw new ExpectedError("package.json version is not valid");
  }
  if ("main" in pkgJson) {
    throw new ExpectedError("remove main from package.json");
  }

  const pkgJsonName = typeof pkgJson.name === "string" ? pkgJson.name : "";
  if (!pkgJsonName) {
    throw new ExpectedError("package.json name is not valid");
  }

  const pkgJsonLicence = typeof pkgJson.license === "string" ? pkgJson.license : "";
  if (!pkgJsonLicence) {
    throw new ExpectedError('package.json needs a licence ("license")');
  }

  const result = await readExec("npm", ["show", pkgJsonName, "version", "--no-offline"]);

  let lastPublishedVersion: Version;
  let unpublished = false;
  if (result.exitCode) {
    if (!result.output.some(([type, message]) => type === "stderr" && message.includes("E404"))) {
      throw new ExpectedError(`error when checking the last published version of ${pkgJsonName}`);
    }
    unpublished = true;
    lastPublishedVersion = [0, 0, 0];
  } else {
    lastPublishedVersion = strToVersion(
      result.output
        .filter(([type]) => type === "stdout")
        .map(([, stdout]) => stdout)
        .join("")
        .split("\n")[0]
        ?.trim() || "",
    ) ?? [0, 0, 0];
  }
  const lastPublishedVersionStr = unpublished
    ? "(unpublished)"
    : versionToStr(lastPublishedVersion);

  const npmWhoAmI = await stdoutExec("npm", ["whoami"]);
  if (npmWhoAmI.exitCode) {
    throw new ExpectedError("Not logged into npm: `npm login`");
  } else {
    const user = npmWhoAmI.stdout.trim().toLowerCase();
    const owners = await readExec("npm", ["owner", "ls", pkgJsonName, "--no-offline"]);
    if (owners.exitCode) {
      if (lastPublishedVersionStr !== "(unpublished)") {
        throw new ExpectedError(
          "Unexpected error when attempting to look up package owners",
          owners.output,
        );
      }
    } else {
      const listed = owners.output
        .filter(([type]) => type === "stdout")
        .map(([, stdout]) => stdout)
        .join("")
        .split("\n")
        .map((line) => line.split("<")[0])
        .map((owner) => (owner ?? "").trim().toLowerCase())
        .filter((owner) => owner !== "");

      if (!listed.includes(user)) {
        throw new ExpectedError(
          "You do not have permission to release this package",
          owners.output,
        );
      }
    }
  }

  // ---

  const comparison = compareVersions(pkgJsonVersion, lastPublishedVersion);
  if (comparison < 0) {
    throw new ExpectedError(
      `package.json version of ${pkgJsonName} (${pkgJsonVersion}) is behind npm (${versionToStr(lastPublishedVersion)})` +
        "\nset to same as npm for auto increment (or further ahead to manually select a version)",
    );
  }

  // ---

  const tags = await readExec("git", ["tag", "--list", "v*"]);
  if (tags.exitCode !== 0) {
    throw new ExpectedError("Could not look up git tags", tags.output);
  }

  const latestTagVersion =
    tags.output
      .filter(([type]) => type === "stdout")
      .map(([, stdout]) => stdout)
      .join("")
      .split("\n")
      .map((line) => strToVersion(line.slice(1)))
      .filter((v) => v !== null)
      .sort((a, b) => -compareVersions(a, b))[0] || null;

  const log = await readExec("git", [
    "--no-pager",
    "log",
    "--pretty=format:%H%x1f%B%x1e",
    ...(latestTagVersion ? [`v${versionToStr(latestTagVersion)}..HEAD`] : []),
  ]);
  if (log.exitCode) {
    throw new ExpectedError("Git log failed", log.output);
  }
  const commitsSinceLastTag = log.output
    .filter(([type]) => type === "stdout")
    .map(([, stdout]) => stdout)
    .join("")
    .split("\x1e")
    .flatMap((record) => {
      const trimmed = record.trim();
      if (trimmed === "") {
        return [];
      }
      const separator = trimmed.indexOf("\x1f");
      const hash = separator === -1 ? trimmed : trimmed.slice(0, separator);
      const message = separator === -1 ? "" : trimmed.slice(separator + 1);
      // changelog entries use only the header line: the body may contain
      // trailers such as Co-Authored-By which should not be listed
      const header = message.split("\n")[0] ?? message;

      let semver: "patch" | "minor" | "major" = "patch";
      const { commit, problems } = parseCommitMessage(message);
      if (commit && problems.length === 0) {
        if (commit.breaking) {
          semver = "major";
        } else if (commit.type === "feat") {
          semver = "minor";
        }
      }

      return [{ hash, header, message, semver }];
    });

  const semverVersion = getNextVersion(
    lastPublishedVersion,
    commitsSinceLastTag.reduce<"major" | "minor" | "patch">(
      // this works because major, minor and patch happen to be in alphabetical order
      // biome-ignore lint/complexity/useMathMinMax: Math.min does not accept strings
      (semver, commit) => (commit.semver < semver ? commit.semver : semver),
      "patch",
    ),
  );
  const shouldUsePkgJsonVersion = compareVersions(pkgJsonVersion, semverVersion) >= 0;
  if (commitsSinceLastTag.length === 0 && !shouldUsePkgJsonVersion) {
    throw new ExpectedError(
      "No commits since last tag, manual change to package.json version to re-publish in a different version",
    );
  }

  let prevReadme: string;
  try {
    prevReadme = await readFile("README.md", "utf8");
  } catch {
    prevReadme = "";
  }
  if (!prevReadme.includes("<!-- DO NOT EDIT THIS FILE")) {
    throw new ExpectedError(
      "Existing README looks as if it has been created or edited independently of lib-easy." +
        "\nQuitting to avoid overwriting; update SOURCE.md with any updates and remove README.md",
    );
  }

  // calculate coverage
  const coverageResult = await readExec("node", [
    "--test",
    `--test-reporter=${REPORTER_PATH}`,
    "--experimental-test-coverage",
    "src/**/*.test.ts",
  ]);
  if (coverageResult.exitCode) {
    throw new ExpectedError(
      "coverage run in prePublish unexpectedly failed (tests passed earlier)",
      coverageResult.output,
    );
  }
  const coveragePercent = Number.parseInt(
    coverageResult.output
      .filter(([type]) => type === "stdout")
      .map(([, stdout]) => stdout)
      .join(""),
    10,
  );
  if (coveragePercent < 0 || coveragePercent > 100 || Number.isNaN(coveragePercent)) {
    throw new Error(`Coverage output was not expected: ${JSON.stringify(coverageResult.output)}`);
  }

  const versionToRelease = shouldUsePkgJsonVersion ? pkgJsonVersion : semverVersion;
  const versionToReleaseStr = versionToStr(versionToRelease);

  const majors = commitsSinceLastTag.filter(({ semver }) => semver === "major");
  const minors = commitsSinceLastTag.filter(({ semver }) => semver === "minor");
  const patches = commitsSinceLastTag.filter(({ semver }) => semver === "patch");

  const changelogMarkdown = [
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

  console.log(`${lastPublishedVersionStr} => ${versionToReleaseStr}\n`);
  console.log(changelogMarkdown);

  console.log("");

  console.log(
    "Before publishing, do you need to update the README template? (docs/SOURCE.md)" +
      "\n(e.g. the code examples within)",
  );

  let readmeSource: string;
  try {
    readmeSource = (await readFile("docs/SOURCE.md", "utf8")).trim();
  } catch {
    readmeSource = "";
  }

  const matchingCodeBlock = readmeSource.match(CODE_BLOCK_REGEX);
  const warnings: string[] = [];
  if ("dependencies" in pkgJson) {
    //
    const deps = pkgJson.dependencies;
    if (
      !(
        typeof deps === "object" &&
        deps &&
        !Array.isArray(deps) &&
        Object.entries(deps).every(([, value]) => typeof value === "string")
      )
    ) {
      throw new ExpectedError("package.json dependencies is malformed");
    }

    for (const [key, value] of Object.entries(deps)) {
      if (!value || WEAK_DEP_VERSION_REGEX.test(value)) {
        warnings.push(
          `dependency ${JSON.stringify(key)} is empty or unbounded: ${JSON.stringify(value)}`,
        );
      }
    }
  }
  if (coveragePercent < MIN_COVERAGE) {
    warnings.push(`coverage is low <${MIN_COVERAGE}%`);
  }
  if (compareVersions(versionToRelease, [1, 0, 0]) < 0) {
    warnings.push("this package won't be counted as stable, as it is pre 1.0.0");
  }
  if (
    !(
      "keywords" in pkgJson &&
      Array.isArray(pkgJson.keywords) &&
      pkgJson.keywords.every((val) => typeof val === "string") &&
      pkgJson.keywords.length >= MIN_KEYWORDS
    )
  ) {
    warnings.push("package.json should have keywords an array of at least seven strings");
  }
  if (
    !(
      "files" in pkgJson &&
      Array.isArray(pkgJson.files) &&
      pkgJson.files.every((val) => typeof val === "string") &&
      pkgJson.files.length > 0
    )
  ) {
    warnings.push("package.json should have a files string array (non empty)");
  }
  if (!("homepage" in pkgJson && typeof pkgJson.homepage === "string")) {
    warnings.push("package.json should have a homepage");
  }
  let repoHost = "";
  if (
    "repository" in pkgJson &&
    typeof pkgJson.repository === "object" &&
    pkgJson.repository &&
    "url" in pkgJson.repository &&
    typeof pkgJson.repository.url === "string" &&
    GIT_REPO_REGEX.test(pkgJson.repository.url)
  ) {
    if ("homepage" in pkgJson && typeof pkgJson.homepage === "string") {
      try {
        const homepageHost = new URL(pkgJson.homepage).hostname;
        repoHost = new URL(pkgJson.repository.url.slice("git+".length)).hostname;
        if (homepageHost === repoHost) {
          warnings.push("package.json homepage domain is same as repo domain");
        }
      } catch {
        warnings.push("package.json homepage url could not be parsed");
      }
    }
  } else {
    warnings.push(
      'package.json should have a "repository" with url in form { "url": "git+https://???.git" }',
    );
  }
  const matches = [...readmeSource.matchAll(BADGE_IMAGE_REGEX)];
  if (matches.length < MIN_BADGES) {
    warnings.push(`README source has less then ${MIN_BADGES} badge images`);
  }
  await Promise.all(
    [...collectStrings(pkgJson.exports)].map(async (target) => {
      const normalised = join(target);
      const isDist = normalised.startsWith("dist/");

      const code = await readFile(target, "utf8");
      const lines = code.split("\n");
      const firstLine = lines[0]?.startsWith("#!") ? lines[1] : lines[0];
      if (!firstLine?.startsWith("/**")) {
        warnings.push(
          `${target} should have a JSDoc comment at the start of the file (either first line, or line after #! line)` +
            (isDist ? `\nAdd it to dist/${normalised.slice("dist/".length)}` : ""),
        );
      }
      if (!code.includes("@license")) {
        warnings.push(`${target} should include a comment to @license within the file`);
      }
    }),
  );

  // TODO: add warning if not true: non empty export level jsdoc comment on each module export

  const totalTestFileBytes = (
    await Promise.all(
      (
        await readDirRecursive("src")
      )
        .filter((filePath) => filePath.includes(".test."))
        .map(async (testFile) => (await stat(testFile)).size),
    )
  ).reduce((a, b) => a + b, 0);
  if (totalTestFileBytes < MIN_TEST_BYTES) {
    warnings.push(
      `Not enough tests (*.test.* files) - expected min ${MIN_TEST_BYTES}B, actual ${totalTestFileBytes}B`,
    );
  }

  if (matchingCodeBlock) {
    console.log(
      "before releasing, double-check that the example code in the README source is correct:",
    );
    console.log((matchingCodeBlock[1] as string).trim());
  } else {
    warnings.push("no typescript/javascript code block in README source (docs/SOURCE.md)");
  }

  if (warnings.length > 0) {
    console.log("warnings:");
    for (const warning of warnings) {
      console.log(`- ${warning}`);
    }
    console.log("");
  }

  // --ignore-scripts: this dry run is only for the package size report, and
  // running scripts here would re-enter prepublishOnly (i.e. this very flow)
  const dryRun = await readExec("npm", [
    "publish",
    "--dry-run",
    "--ignore-scripts",
    "--loglevel",
    "info",
  ]);
  if (dryRun.exitCode) {
    throw new ExpectedError("npm publish --dry-run failed", dryRun.output);
  }
  const packageSize = (
    (
      dryRun.output
        .filter(([type]) => type === "stderr")
        .map(([, stderr]) => stderr)
        .join("")
        .split("\n")
        .find((l) => l.includes("package size: ")) ?? "npm notice package size: unknown"
    ).split("package size: ")[1] ?? "unknown"
  ).replaceAll(" ", "");

  const answer = (await ask(`\nRelease ${versionToReleaseStr}? [N/y]`)).trim().toLowerCase();
  if (answer !== "y") {
    throw new ExpectedError("release cancelled");
  }
  console.log("releasing...");

  // CHANGELOG
  let prevChangelog: string;
  try {
    prevChangelog = (await readFile("CHANGELOG.md", "utf8")).trim();
  } catch {
    prevChangelog = "";
  }

  const [_, ...prevChangelogSections] = prevChangelog.split("\n## ");
  await writeFile(
    "CHANGELOG.md",
    `# Changelog\n${[`v${versionToReleaseStr}\n\n${changelogMarkdown}`, ...prevChangelogSections]
      .map((section) => `\n## ${section.trim()}`)
      .join("\n")}\n`,
  );

  // README
  const variableMap: Record<string, string> = {
    PACKAGE_NAME: pkgJsonName,
    LICENCE: pkgJsonLicence,
    BADGE_DEPENDENCIES: "0",
    BADGE_LICENCE: "CC BY 4.0",
    BADGE_NPM: `v${versionToReleaseStr}`,
    BADGE_SIZE: packageSize,
    BADGE_TYPES: "typescript",
    BADGE_COVERAGE: `${coveragePercent}%`,
  };

  const writeReadme = async () => {
    await writeFile(
      "README.md",
      "<!-- DO NOT EDIT THIS FILE. This file is autogenerated during npm publish. Edit docs/SOURCE.md instead -->\n\n" +
        readmeSource.replace(README_VARIABLE_REGEX, (_: string, variableName: string) => {
          const replacement = variableMap[variableName];
          if (!replacement) {
            throw new ExpectedError(`Unexpected use of XZX_${variableName}_ZXZ`);
          }

          if (variableName.startsWith("BADGE_")) {
            const key = variableName.slice("BADGE_".length).toLowerCase();
            mkdirSync("docs/badges", { recursive: true });
            const svgFilePath = `docs/badges/badge.${key}.svg`;
            writeFileSync(svgFilePath, getSmartBadgeSvg(key, replacement));
            return `![${key}: ${replacement.replaceAll("]", "\\]")}](${svgFilePath})`;
          }

          return replacement;
        }) +
        "\n",
    );
  };
  await writeReadme();
  pkgJson.version = versionToReleaseStr;
  await writeFile("package.json", `${JSON.stringify(pkgJson, null, 2)}\n`);

  // GIT
  await exec("git", ["add", "-A"]);
  await exec("git", ["commit", "-m", `ci: release v${versionToReleaseStr}`]);
  await exec("git", ["tag", "-a", `v${versionToReleaseStr}`, "-m", versionToReleaseStr]);
  await exec("git", ["push"]);
  await exec("git", ["push", "origin", `v${versionToReleaseStr}`]);

  console.log("if repo is github, generate github release link");
  if (repoHost === "github.com") {
    console.log("Prefilled GitHub release link:");
    console.log(
      `${pkgJson.homepage}/releases/new?tag=v${versionToReleaseStr}&title=v${versionToReleaseStr}&body=${encodeURIComponent(changelogMarkdown)}`,
    );
  }

  console.log(`\nv${versionToReleaseStr} ready to publish!\n`);
}
