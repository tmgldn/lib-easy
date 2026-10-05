import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildProject } from "../build/build.ts";
import { runChecks } from "../check/checks.ts";
import { formatProblems, parseCommitMessage } from "../commit/commit.ts";
import { runPreCommit } from "../preCommit/preCommit.ts";
import { runRelease } from "../release/release.ts";
import { applyContract } from "../sync/apply.ts";
import { configFindings } from "../sync/findings.ts";
import { errorMessage } from "../util/out.ts";
import { version } from "../util/self.ts";
import { runAttached } from "../util/spawn.ts";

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
  const code = await runChecks(process.cwd());
  if (code !== 0) {
    console.log("prePublish: refused, check failed");
    return 1;
  }
  return runRelease(process.cwd());
}

const commands: Record<string, CommandFn> = {
  build: async () => {
    try {
      const result = await buildProject(process.cwd());
      console.log(`build: compiled to ${result.outDir}/`);
      for (const bin of result.bins) {
        console.log(`build: bin ${bin} is executable`);
      }
      if (result.bins.length === 0) {
        console.log("build: package.json declares no bin");
      }
      return 0;
    } catch (error) {
      console.log(`build: ${errorMessage(error)}`);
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
    const root = process.cwd();
    if (!existsSync(join(root, ".git"))) {
      const code = await runAttached("git", ["init", "-b", "main"], { cwd: root });
      if (code === 0) {
        console.log("created  git repository on branch main");
      }
    }
    if (existsSync(join(root, "package.json"))) {
      console.log("sync: running npm install");
      await runAttached("npm", ["install"], { cwd: root });
    }
    const { outcomes, rangeChanged } = await applyContract(root);
    for (const outcome of outcomes) {
      console.log(`${outcome.action}  ${outcome.target}`);
    }
    if (rangeChanged && existsSync(join(root, "node_modules"))) {
      console.log("sync: lib-easy dependency range updated; run `npm install` to install it");
    }
    let failed = false;
    for (const finding of await configFindings(root)) {
      if (!finding.ok) {
        failed = true;
        console.log(`FAIL  ${finding.name}: ${finding.message}`);
      }
    }
    const code = await runChecks(root);
    return failed || code !== 0 ? 1 : 0;
  },
  prePublish,
  // Hidden commands
  preCommit: () => runPreCommit(process.cwd()),
  prePush: () => runChecks(process.cwd()),
  commitMsg: async (argv: string[]): Promise<number> => {
    const root = process.cwd();
    const [messageFile] = argv;
    if (messageFile === undefined) {
      console.error("commitMsg: needs the message file path");
      return 1;
    }
    const message = await readFile(resolve(root, messageFile), "utf8");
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
      console.error(`lib-easy: ${errorMessage(error)}`);
      process.exitCode = 1;
    },
  );
}
