import { join } from "node:path/posix";
import { ExpectedError } from "./error.ts";
import { readExec } from "./exec.ts";
import { readPkgJson } from "./pkgJson.ts";
import { libEasyRoot } from "./self.ts";

/** Run the test suite with coverage and return the overall line coverage percentage. */
export async function getCoveragePercent(): Promise<number> {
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

/** Formatted install size (own unpacked size plus production dependencies). */
export { getInstallSize } from "./installSize.ts";

/** These types are guaranteed by checks before these helpers are reachable. */
type PkgJson = {
  name: string;
  version: string;
  type: "module";
  license: string;
  main?: undefined;
  dependencies?: Record<string, string>;
  libEasySource: number;
  devDependencies: { "lib-easy": string; [k: string]: unknown };
  scripts: {
    test: string;
    lint: string;
    fix: string;
    build: string;
    prepublishOnly: string;
    [k: string]: unknown;
  };
  [k: string]: unknown;
};

export async function getPkgJson(): Promise<PkgJson> {
  return (await readPkgJson()) as PkgJson;
}
