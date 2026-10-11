// // biome-ignore lint/style/noExcessiveLinesPerFile: <explanation>
// import { existsSync } from "node:fs";
// import { readFile, rm, writeFile } from "node:fs/promises";
// import { writeChangelogSection } from "../changelog/changelog.ts";
// import { injectBanners } from "../prePublish/banner.ts";
// import { type GitStatus, readGitStatus } from "../prePublish/git.ts";
// import { confirmPlan, inferPlan } from "../prePublish/plan.ts";
// import { npmAudit } from "../prePublish/registry.ts";
// import { biomeBin, knipBin } from "../util/bins.ts";
// import { version } from "../util/self.ts";
// import { capture, runAttached } from "../util/spawn.ts";
// import { buildProject } from "./build/build.ts";
// import { runChecks } from "./check/checks.ts";
// import { formatProblems, parseCommitMessage } from "./commit/commit.ts";
// import { configFindings } from "./sync/findings.ts";

// type CommandFn = (argv: string[]) => number | Promise<number>;

// const usage = `usage: lib-easy <command>

// commands:
//   # build       build ESM + .d.ts output and make the package.json bin targets executable
//   # dev         run tests in watch mode
//   # coverage    run the tests with coverage
//   # sync        converge the project onto the lib-easy contract, then run the checks
//   # prePublish  run the release flow up to, but not including, npm publish

//   test watch/coverage
//   build
//   lint summary
//   fix unsafe

//   preCommit
//   prePush
//   prePublish
// `;

// const commands: Record<string, CommandFn> = {
//   build: async () => {
//     try {
//       const result = await buildProject();
//       console.log(`build: compiled to ${result.outDir}/`);
//       for (const bin of result.bins) {
//         console.log(`build: bin ${bin} is executable`);
//       }
//       if (result.bins.length === 0) {
//         console.log("build: package.json declares no bin");
//       }
//       return 0;
//     } catch (error) {
//       console.log(`build: ${error instanceof Error ? error.message : String(error)}`);
//       return 1;
//     }
//   },
//   // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: <explanation>
//   // biome-ignore lint/complexity/noExcessiveLinesPerFunction: <explanation>
//   async prePublish(): Promise<number> {
//     if (!existsSync("package.json")) {
//       console.log("release: must be run from a package root (package.json not found)");
//       return 1;
//     }
//     const pkg = JSON.parse(await readFile("package.json", "utf8"));

//     // ---
//     let status: GitStatus;
//     try {
//       status = readGitStatus();
//     } catch (error) {
//       console.log(`release: ${error instanceof Error ? error.message : "git failed"}`);
//       return 1;
//     }
//     if (status.branch !== "main") {
//       console.log(`release: can only release from main (currently on "${status.branch}")`);
//       return 1;
//     }
//     if (!status.clean) {
//       console.log("release: local has uncommitted files");
//       return 1;
//     }
//     if (status.remotes.length === 0) {
//       console.log(
//         "release: no git remote configured; add one before releasing (the release must be pushed)",
//       );
//       return 1;
//     }
//     if (status.upstream === null) {
//       console.log("release: main must track origin/main");
//       return 1;
//     }
//     if (status.ahead !== 0 || status.behind !== 0) {
//       console.log("release: local is not level with remote; push or pull first");
//       return 1;
//     }
//     console.log("release: fetching remotes");
//     const fetch = await runAttached("git", ["fetch", "--all", "--prune"]);
//     if (fetch !== 0) {
//       console.log("release: git fetch failed");
//       return 1;
//     }

//     //---
//     // Config findings, the same checks lib-easy sync reports.
//     const failures = (await configFindings()).filter((finding) => !finding.ok);
//     if (failures.length > 0) {
//       for (const finding of failures) {
//         console.log(`release: ${finding.name}: ${finding.message}`);
//       }
//       return 1;
//     }
//     console.log("release: running npm audit");
//     try {
//       await npmAudit();
//     } catch (error) {
//       console.log(`release: ${error instanceof Error ? error.message : "npm audit failed"}`);
//       return 1;
//     }
//     //---

//     // biome-ignore lint/correctness/noUndeclaredVariables: <explanation>
//     const plan = await inferPlan(pkg);
//     if (typeof plan === "number") {
//       return plan;
//     }
//     const declined = await confirmPlan(plan);
//     if (declined !== null) {
//       return declined;
//     }

//     const npm = (args: readonly string[]): Promise<number | null> => runAttached("npm", args);

//     const ignoreSignal = (): void => undefined;
//     process.on("SIGINT", ignoreSignal);
//     process.on("SIGQUIT", ignoreSignal);
//     process.on("SIGTERM", ignoreSignal);
//     try {
//       for (const [description, action] of [
//         [
//           "update the version in package.json",
//           async () => {
//             pkg.version = plan.next;
//             await writeFile("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
//           },
//         ],
//         [
//           "add the release section to CHANGELOG.md",
//           () => writeChangelogSection(`## v${plan.next}`),
//         ],
//         [
//           "reinstall dependencies from scratch",
//           async () => {
//             await rm("node_modules", { recursive: true, force: true });
//             return npm(["install", "--engine-strict"]);
//           },
//         ],
//         ["run the build", () => npm(["run", "build"])],
//         ["run checkBuild", () => npm(["run", "checkBuild"])],
//         [
//           "inject licence banners into the build output",
//           async () => {
//             await injectBanners(pkg);
//           },
//         ],
//         [
//           "commit the release",
//           async () => {
//             const code = await runAttached("git", ["add", "-A"]);
//             if (code !== 0) {
//               return code;
//             }
//             return runAttached("git", ["commit", "-m", `ci: release v${plan.next}`]);
//           },
//         ],
//         [
//           `tag v${plan.next}`,
//           () => runAttached("git", ["tag", "-a", `v${plan.next}`, "-m", plan.next]),
//         ],
//         [
//           "push commits and tag",
//           async () => {
//             const code = await runAttached("git", ["push"]);
//             if (code !== 0) {
//               return code;
//             }
//             return runAttached("git", ["push", "origin", `v${plan.next}`]);
//           },
//         ],
//       ] as const) {
//         // biome-ignore lint/performance/noAwaitInLoops: release steps run in order and stop at the first failure
//         if (await action()) {
//           console.log(`release: failed while running: ${description}`);
//           return 1;
//         }
//       }
//     } finally {
//       process.off("SIGINT", ignoreSignal);
//       process.off("SIGQUIT", ignoreSignal);
//       process.off("SIGTERM", ignoreSignal);
//     }

//     console.log("release: run npm publish when ready");

//     if (typeof pkg.homepage === "string" && pkg.homepage.startsWith("https://github.com/")) {
//       console.log("release: prefilled GitHub release link:");
//       console.log(
//         `${pkg.homepage}/releases/new?tag=v${plan.next}&title=v${plan.next}&body=${encodeURIComponent(plan.markdown)}`,
//       );
//     }
//     console.log(`release: v${plan.next} ready`);
//     // biome-ignore lint/style/noProcessEnv: npm_command marks the re-run inside npm publish
//     if (process?.env?.npm_command !== "publish") {
//       console.log("release: this command does not actually publish, run `npm publish`");
//     }
//     return 0;
//   },
//   // Hidden commands
//   preCommit: async (): Promise<number> => {
//     let getBranch = capture("git", ["branch", "--show-current"]);
//     if (getBranch.status) {
//       console.error("preCommit: failed because not on a branch");
//       return 1;
//     }
//     let currentBranch = getBranch.stdout.trim();

//     if (currentBranch === "master") {
//       console.log("preCommit: Renaming master to main");
//       if (
//         capture("git", ["branch", "-m", "main"]).status ||
//         capture("git", ["branch", "-u", "origin/main", "main"]).status
//       ) {
//         console.log(
//           "preCommit: Could not move master to main. Fix and run `git branch -m master main && git branch -u origin/main main`",
//         );
//         return 1;
//       }
//       console.log("preCommit: Successfully renamed to main, Git host may need to be reconfigured");
//     }

//     getBranch = capture("git", ["branch", "--show-current"]);
//     if (getBranch.status) {
//       return 1;
//     }
//     currentBranch = getBranch.stdout.trim();

//     if (currentBranch === "main") {
//       await Promise.resolve(console.log("run checks"));
//     }
//     console.log("preCommit: Not on main, skipping checks");
//     return 0;
//   },
//   prePush: runChecks,
//   commitMsg: async (argv: string[]): Promise<number> => {
//     const [messageFile] = argv;
//     if (messageFile === undefined) {
//       console.error("commitMsg: needs the message file path");
//       return 1;
//     }
//     const message = await readFile(messageFile, "utf8");
//     const { commit, problems } = parseCommitMessage(message);
//     if (commit === null || problems.length > 0) {
//       console.error("commitMsg: rejected");
//       console.error(formatProblems(problems));
//       // biome-ignore lint/security/noSecrets: the conventional commit grammar, not a credential
//       console.error('commitMsg: expected "<type>[scope][!]: <description>"');
//       return 1;
//     }
//     return 0;
//   },
// };

// export async function run(argv: string[]): Promise<number> {
//   const [name, ...rest] = argv;
//   if (name === undefined) {
//     // help
//     console.log(`lib-easy@${version()}`);
//     console.log(usage);
//     return 0;
//   }
//   const command = commands[name];
//   if (command === undefined) {
//     console.error(`lib-easy: unknown command "${name}"`);
//     console.error(usage);
//     return 1;
//   }
//   return await command(rest);
// }

// // Development entrypoint: `node src/run.ts <command>` runs without a built bin.
// if (import.meta.main === true) {
//   run(process.argv.slice(2)).then(
//     (code) => {
//       process.exitCode = code;
//     },
//     (error: unknown) => {
//       console.error(`lib-easy: ${error instanceof Error ? error.message : String(error)}`);
//       process.exitCode = 1;
//     },
//   );
// }
