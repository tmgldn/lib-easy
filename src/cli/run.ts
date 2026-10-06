import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildProject } from "../build/build.ts";
import { runChecks } from "../check/checks.ts";
import { formatProblems, parseCommitMessage } from "../commit/commit.ts";
import { runRelease } from "../release/release.ts";
import { applyContract } from "../sync/apply.ts";
import { configFindings } from "../sync/findings.ts";
import { version } from "../util/self.ts";
import { capture, runAttached } from "../util/spawn.ts";

type CommandFn = (argv: string[]) => number | Promise<number>;

const usage = `usage: lib-easy <command>

commands:
  build       build ESM + .d.ts output and make the package.json bin targets executable
  dev         run tests in watch mode
  coverage    run the tests with coverage
  sync        converge the project onto the lib-easy contract, then run the checks
  prePublish  run the release flow up to, but not including, npm publish`;

export async function prePublish(): Promise<number> {
  console.log("prePublish: running the full check first");
  const code = await runChecks();
  if (code !== 0) {
    console.log("prePublish: refused, check failed");
    return 1;
  }
  return runRelease();
}

const commands: Record<string, CommandFn> = {
  build: async () => {
    try {
      const result = await buildProject();
      console.log(`build: compiled to ${result.outDir}/`);
      for (const bin of result.bins) {
        console.log(`build: bin ${bin} is executable`);
      }
      if (result.bins.length === 0) {
        console.log("build: package.json declares no bin");
      }
      return 0;
    } catch (error) {
      console.log(`build: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  },
  dev: async () => {
    console.log("dev: node --test --watch (ctrl-c to stop)");
    const code = await runAttached(process.execPath, ["--test", "--watch", "src/**/*.test.ts"]);
    return code ?? 0;
  },
  coverage: async () => {
    console.log("coverage: node --test --experimental-test-coverage");
    const code = await runAttached(process.execPath, [
      "--test",
      "--experimental-test-coverage",
      "src/**/*.test.ts",
    ]);
    return code ?? 0;
  },
  sync: async () => {
    if (!existsSync(resolve(".git"))) {
      const code = await runAttached("git", ["init", "-b", "main"]);
      if (code === 0) {
        console.log("created  git repository on branch main");
      }
    }
    if (existsSync(resolve("package.json"))) {
      console.log("sync: running npm install");
      await runAttached("npm", ["install"]);
    }
    const { outcomes, rangeChanged } = await applyContract();
    for (const outcome of outcomes) {
      console.log(`${outcome.action}  ${outcome.target}`);
    }
    if (rangeChanged && existsSync(resolve("node_modules"))) {
      console.log("sync: lib-easy dependency range updated; run `npm install` to install it");
    }
    let failed = false;
    for (const finding of await configFindings()) {
      if (!finding.ok) {
        failed = true;
        console.log(`FAIL  ${finding.name}: ${finding.message}`);
      }
    }
    const code = await runChecks();
    return failed || code !== 0 ? 1 : 0;
  },
  prePublish,
  // Hidden commands
  preCommit: async (): Promise<number> => {
    let getBranch = capture("git", ["branch", "--show-current"]);
    if (getBranch.status) {
      console.error("preCommit: failed because not on a branch");
      return 1;
    }
    let currentBranch = getBranch.stdout.trim();

    if (currentBranch === "master") {
      console.log("preCommit: Renaming master to main");
      if (
        capture("git", ["branch", "-m", "main"]).status ||
        capture("git", ["branch", "-u", "origin/main", "main"]).status
      ) {
        console.log(
          "preCommit: Could not move master to main. Fix and run `git branch -m master main && git branch -u origin/main main`",
        );
        return 1;
      }
      console.log("preCommit: Successfully renamed to main, Git host may need to be reconfigured");
    }

    getBranch = capture("git", ["branch", "--show-current"]);
    if (getBranch.status) {
      return 1;
    }
    currentBranch = getBranch.stdout.trim();

    if (currentBranch === "main") {
      return await runChecks();
    }
    console.log("preCommit: Not on main, skipping checks");
    return 0;
  },
  prePush: runChecks,
  commitMsg: async (argv: string[]): Promise<number> => {
    const [messageFile] = argv;
    if (messageFile === undefined) {
      console.error("commitMsg: needs the message file path");
      return 1;
    }
    const message = await readFile(resolve(messageFile), "utf8");
    const { commit, problems } = parseCommitMessage(message);
    if (commit === null || problems.length > 0) {
      console.error("commitMsg: rejected");
      console.error(formatProblems(problems));
      // biome-ignore lint/security/noSecrets: the conventional commit grammar, not a credential
      console.error('commitMsg: expected "<type>[scope][!]: <description>"');
      return 1;
    }
    return 0;
  },
};

export async function run(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined) {
    // help
    console.log(`lib-easy@${version()}`);
    console.log(usage);
    return 0;
  }
  const command = commands[name];
  if (command === undefined) {
    console.error(`lib-easy: unknown command "${name}"`);
    console.error(usage);
    return 1;
  }
  return await command(rest);
}

// Development entrypoint: `node src/cli/run.ts <command>` runs without a built bin.
if (import.meta.main === true) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(`lib-easy: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    },
  );
}
