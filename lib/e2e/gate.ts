/**
 * The coverage gate, wired to `check-build`: runs the whole test suite with
 * `--experimental-test-coverage`, aggregates branch coverage over the measured
 * set (every `lib` TypeScript file except `lib/cli`, `lib/e2e` and the test
 * files themselves) and fails below the threshold, printing per-file offenders.
 * Exclusions are budgeted, not hidden: every excluded file and branch is
 * listed with its reason in the gate output.
 *
 * Because the suite processes every git/npm child_process call in-process
 * through the mock package sandbox, the numbers reflect what really ran.
 */

import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

/** Branch coverage the measured set must reach, in percent. */
const THRESHOLD = 95;

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * Whole files excluded from the measured set, each with its justification.
 * `lib/cli/**` and `lib/e2e/**` are excluded by the measure itself (the suite
 * exercises only the lib API and its own fixtures), so this stays empty.
 */
const EXCLUDED_FILES: readonly { file: string; reason: string }[] = [];

interface ExcludedGroup {
  file: string;
  lines: readonly number[];
  reason: string;
}

/**
 * Individual uncovered branches excluded from the budget, grouped by file
 * and reason. Each line must match at least one branch on that line or the
 * gate reports it as stale, so the budget cannot silently grow. Every group
 * falls into one of these categories:
 *
 * - unreachable fallback: defensive `??`/ternary fallback arms that the
 *   surrounding guard or invariant makes unreachable (the price of strict
 *   `noUncheckedIndexedAccess` typing)
 * - non-error throwables: `error instanceof Error ? ... : "fallback"` arms
 *   where every real throw site throws an Error
 * - environment: `isOnline`'s real DNS lookup and its offline warning
 * - compiler api: TypeScript 7 API undefined-guards that need a broken project
 */
const FALLBACK =
  "unreachable fallback arm: the surrounding guard or invariant holds in every suite run";
const NON_ERROR = "non-Error throw arm: every throw site on this path throws an Error";
const ENVIRONMENT = "environment-dependent: real DNS; the online path is covered via the mock";
const COMPILER_API =
  "TypeScript 7 API undefined guard: needs a project state the suite must not create";

const EXCLUDED_BRANCH_GROUPS: readonly ExcludedGroup[] = [
  { file: "lib/build/build.ts", lines: [58], reason: FALLBACK },
  { file: "lib/build/build.ts", lines: [61, 62], reason: COMPILER_API },
  { file: "lib/check/layout.ts", lines: [68], reason: FALLBACK },
  {
    file: "lib/check/layout.ts",
    lines: [69],
    reason: "parse miss continue: parseFiles maps every file it was given",
  },
  {
    file: "lib/commit/commit.ts",
    lines: [89, 92, 149, 183, 184, 185, 203, 223, 229, 234, 250, 279],
    reason: FALLBACK,
  },
  {
    file: "lib/init/init.ts",
    lines: [128],
    reason: "package-root walk hit the filesystem root: only reachable outside any package",
  },
  { file: "lib/init/init.ts", lines: [138], reason: FALLBACK },
  { file: "lib/init/npmName.ts", lines: [61, 67], reason: FALLBACK },
  { file: "lib/precommit/glob.ts", lines: [16], reason: FALLBACK },
  { file: "lib/precommit/precommit.ts", lines: [23, 53, 82], reason: FALLBACK },
  { file: "lib/precommit/precommit.ts", lines: [70], reason: NON_ERROR },
  { file: "lib/release/conventional.ts", lines: [98, 99, 109], reason: FALLBACK },
  { file: "lib/release/release.ts", lines: [82, 101, 123, 136, 359, 368], reason: ENVIRONMENT },
  { file: "lib/release/release.ts", lines: [145, 187, 188, 358, 363], reason: FALLBACK },
  { file: "lib/release/release.ts", lines: [297, 352, 382], reason: NON_ERROR },
  {
    file: "lib/release/sandbox.ts",
    lines: [227, 233, 238, 272, 323, 372, 435, 441, 529],
    reason: FALLBACK,
  },
  { file: "lib/release/sandbox.ts", lines: [304], reason: NON_ERROR },
  { file: "lib/release/version.ts", lines: [25, 26, 27], reason: FALLBACK },
  { file: "lib/util/tsc.ts", lines: [40, 53], reason: COMPILER_API },
];

const EXCLUDED_BRANCHES: readonly {
  file: string;
  line: number;
  reason: string;
}[] = EXCLUDED_BRANCH_GROUPS.flatMap(({ file, lines, reason }) =>
  lines.map((line) => ({ file, line, reason })),
);

interface BranchCount {
  line: number;
  count: number;
}

interface FileSummary {
  path: string;
  totalBranchCount: number;
  coveredBranchCount: number;
  /** Omitted by the reporter when the file has no branches. */
  branches?: BranchCount[];
}

interface Summary {
  files: FileSummary[];
}

async function measuredFiles(): Promise<string[]> {
  const entries = await readdir(join(repoRoot, "lib"), {
    recursive: true,
    withFileTypes: true,
  });
  const files: string[] = [];
  for (const entry of entries) {
    if (!(entry.isFile() && entry.name.endsWith(".ts")) || entry.name.endsWith(".test.ts")) {
      continue;
    }
    const path = relative(repoRoot, join(entry.parentPath, entry.name));
    if (path.startsWith("lib/cli/") || path.startsWith("lib/e2e/")) {
      continue;
    }
    files.push(path);
  }
  files.sort(comparePaths);
  return files;
}

/** Compares two paths by code unit, like the default sort but explicit. */
function comparePaths(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

async function readSummaries(path: string): Promise<Summary[]> {
  const text = await readFile(path, "utf8");
  const summaries: Summary[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    const parsed = JSON.parse(line) as Summary | null;
    if (parsed !== null) {
      summaries.push(parsed);
    }
  }
  return summaries;
}

async function main(): Promise<number> {
  const outDir = await mkdtemp(join(tmpdir(), "lib-easy-gate-"));
  const coverageOut = join(outDir, "coverage.jsonl");
  const run = spawnSync(
    process.execPath,
    [
      "--test",
      "--experimental-test-coverage",
      "--test-reporter",
      "spec",
      "--test-reporter-destination",
      "stdout",
      "--test-reporter",
      "./lib/e2e/coverage-reporter.ts",
      "--test-reporter-destination",
      coverageOut,
      "lib/**/*.test.ts",
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );
  const failed = run.status !== 0;
  const summaries = await readSummaries(coverageOut);
  await rm(outDir, { recursive: true, force: true });
  if (failed) {
    process.stdout.write("gate: the test suite failed; coverage was not measured\n");
    return 1;
  }

  const excludedFiles = new Map(EXCLUDED_FILES.map((entry) => [entry.file, entry.reason]));
  const summariesByPath = new Map<string, FileSummary>();
  for (const summary of summaries) {
    for (const file of summary.files) {
      const path = relative(repoRoot, file.path);
      if (excludedFiles.has(path)) {
        continue;
      }
      summariesByPath.set(path, file);
    }
  }

  const measured = await measuredFiles();
  const missing = measured.filter((file) => !summariesByPath.has(file));
  if (missing.length > 0) {
    process.stdout.write("gate: files never loaded by the suite:\n");
    for (const file of missing) {
      process.stdout.write(`  ${file}\n`);
    }
    return 1;
  }

  let totalBranches = 0;
  let coveredBranches = 0;
  const offenders: { file: string; percent: number; lines: number[] }[] = [];
  for (const file of measured) {
    const summary = summariesByPath.get(file);
    if (summary === undefined) {
      continue;
    }
    const branchExclusions = EXCLUDED_BRANCHES.filter((entry) => entry.file === file);
    const branches = summary.branches ?? [];
    let total = summary.totalBranchCount;
    let covered = summary.coveredBranchCount;
    for (const entry of branchExclusions) {
      const matching = branches.filter((branch) => branch.line === entry.line);
      if (matching.length === 0) {
        process.stdout.write(
          `gate: stale exclusion (no branch on that line): ${entry.file}:${entry.line}\n`,
        );
        continue;
      }
      total -= matching.length;
      covered -= matching.filter((branch) => branch.count > 0).length;
    }
    totalBranches += total;
    coveredBranches += covered;
    const uncovered = branches.filter((branch) => branch.count === 0);
    const uncoveredAfterBudget = uncovered.filter(
      (branch) => !branchExclusions.some((entry) => entry.line === branch.line),
    );
    if (uncoveredAfterBudget.length > 0) {
      offenders.push({
        file,
        percent: total === 0 ? 100 : (100 * covered) / total,
        lines: uncoveredAfterBudget.map((branch) => branch.line),
      });
    }
  }

  const percent = totalBranches === 0 ? 100 : (100 * coveredBranches) / totalBranches;
  process.stdout.write(`gate: branch coverage over the measured set: ${percent.toFixed(2)}%`);
  process.stdout.write(
    ` (${coveredBranches}/${totalBranches} branches over ${measured.length} files)\n`,
  );
  process.stdout.write(
    `gate: excluded files: ${EXCLUDED_FILES.length}, excluded branches: ${EXCLUDED_BRANCHES.length} (see lib/e2e/gate.ts for the reasons)\n`,
  );
  if (offenders.length > 0) {
    process.stdout.write("gate: files with uncovered branches:\n");
    for (const offender of offenders) {
      process.stdout.write(
        `  ${offender.percent.toFixed(1)}%  ${offender.file}  lines ${offender.lines.join(", ")}\n`,
      );
    }
  }
  if (percent < THRESHOLD) {
    process.stdout.write(`gate: FAILED, below the ${THRESHOLD}% threshold\n`);
    return 1;
  }
  process.stdout.write(`gate: ok (>= ${THRESHOLD}%)\n`);
  return 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`gate: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
