import { join } from "node:path/posix";
import { ExpectedError } from "./error.ts";
import { readExec } from "./exec.ts";
import { getInstallSize } from "./installSize.ts";
import { readPkgJson } from "./pkgJson.ts";
import { libEasyRoot } from "./self.ts";

/**
 * Measurements exposed to badge resolvers (built-in and project config) as
 * memoized on-demand functions: each computes at most once per process, and only
 * when something actually asks for it. Project configs import these from
 * "lib-easy/measurements" instead of receiving a context argument.
 */

let coveragePromise: Promise<number> | null = null;
let installSizePromise: Promise<string> | null = null;
let pkgJsonPromise: Promise<Record<string, unknown>> | null = null;

/** Run the test suite with coverage and return the overall line coverage percentage. */
async function measureCoveragePercent(): Promise<number> {
  const reporterPath = join(libEasyRoot(), "reporter.js");
  const result = await readExec("node", [
    "--test",
    `--test-reporter=${reporterPath}`,
    "--experimental-test-coverage",
    "src/**/*.test.ts",
  ]);
  if (result.exitCode) {
    throw new ExpectedError("coverage run failed", result.output);
  }
  const coveragePercent = Number.parseInt(
    result.output
      .filter(([type]) => type === "stdout")
      .map(([, stdout]) => stdout)
      .join(""),
    10,
  );
  if (coveragePercent < 0 || coveragePercent > 100 || Number.isNaN(coveragePercent)) {
    throw new Error(`Coverage output was not expected: ${JSON.stringify(result.output)}`);
  }
  return coveragePercent;
}

/** Overall line coverage percentage; the suite runs with coverage on first call only. */
export function coveragePercent(): Promise<number> {
  coveragePromise ??= measureCoveragePercent();
  return coveragePromise;
}

/** Formatted install size (own unpacked size plus production dependencies). */
export function installSize(): Promise<string> {
  installSizePromise ??= getInstallSize();
  return installSizePromise;
}

/** The project's package.json, read once per process. */
export function pkgJson(): Promise<Record<string, unknown>> {
  pkgJsonPromise ??= readPkgJson().then((parsed) => {
    if (parsed === null) {
      throw new ExpectedError("package.json is missing or invalid");
    }
    return parsed;
  });
  return pkgJsonPromise;
}

/** Clear all memoized measurements (used by tests). */
export function resetMeasurements(): void {
  coveragePromise = null;
  installSizePromise = null;
  pkgJsonPromise = null;
}
