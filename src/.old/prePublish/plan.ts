// import { createInterface } from "node:readline";
// import { capture } from "../../util/spawn.ts";
// import type { PackageJsonLike } from "../sync/findings.ts";
// import { compareVersions, strToVersion, type Version, versionToStr } from "../util/version.ts";
// import {
//   buildRelease,
//   getCommitsSinceLastTag,
//   type ReleaseData,
//   renderReleaseMarkdown,
// } from "./conventional.ts";
// import { resolvePublishedVersion, resolveRegistryOwnership } from "./registry.ts";

// export interface ReleasePlan {
//   prev: Version;
//   next: string;
//   data: ReleaseData;
//   markdown: string;
// }

// const FINAL_CHECKLIST = [
//   "do you need to update the readme?",
//   "would anything be better as a peer dependency?",
//   "are the examples in the readme examples for cli/api also tests?",
// ];

// function preparedVersion(pkg: PackageJsonLike): string | null {
//   if (typeof pkg.version !== "string" || pkg.version === "") {
//     return null;
//   }
//   const prepared = capture("git", ["tag", "--list", `v${pkg.version}`]);
//   return prepared.status === 0 && prepared.stdout.trim() === `v${pkg.version}` ? pkg.version : null;
// }

// function commitsSinceTag(): Awaited<ReturnType<typeof getCommitsSinceLastTag>> | number {
//   try {
//     return getCommitsSinceLastTag();
//   } catch (error) {
//     console.log(`release: ${error instanceof Error ? error.message : "git log failed"}`);
//     return 1;
//   }
// }

// function nextVersionOf(projected: Version, pkgJson: Version | null): string {
//   if (pkgJson && compareVersions(pkgJson, projected) > 0) {
//     return versionToStr(pkgJson);
//   }
//   return versionToStr(projected);
// }

// function ask(prompt: string): Promise<string> {
//   const readline = createInterface({ input: process.stdin, output: process.stdout });
//   const endsWithSpace = prompt === "" || prompt.endsWith(" ") || prompt.endsWith("\n");
//   return new Promise((resolve) => {
//     readline.question(endsWithSpace ? prompt : `${prompt} `, (answer) => {
//       readline.close();
//       resolve(answer.trim());
//     });
//   });
// }

// export async function inferPlan(pkg: PackageJsonLike): Promise<ReleasePlan | number> {
//   const published = await resolvePublishedVersion(pkg.name ?? "");
//   if (published.warning !== undefined) {
//     console.log(`release: ${published.warning}`);
//   }
//   if (published.version !== null) {
//     const ownership = await resolveRegistryOwnership(pkg.name ?? "");
//     if (ownership.error !== undefined) {
//       console.log(`release: ${ownership.error}`);
//       return 1;
//     }
//     if (ownership.warning !== undefined) {
//       console.log(`release: ${ownership.warning}`);
//     } else if (!ownership.owned) {
//       console.log(
//         `release: "${pkg.name}" is already owned by someone else on the npm registry; pick another name`,
//       );
//       return 1;
//     }
//   }
//   const commits = commitsSinceTag();
//   if (typeof commits === "number") {
//     return commits;
//   }
//   if (commits.length === 0) {
//     const prepared = preparedVersion(pkg);
//     if (prepared !== null) {
//       console.log(`release: v${prepared} is already prepared; ready for npm publish`);
//       return 0;
//     }
//     console.log("release: no new commits since the last release");
//     return 1;
//   }
//   const prev = published.version ?? [0, 1, 0];
//   const data: ReleaseData = buildRelease(prev, commits);
//   const pkgJsonVersion = typeof pkg.version === "string" ? strToVersion(pkg.version) : null;

//   return {
//     prev,
//     next: nextVersionOf(data.next, pkgJsonVersion),
//     data,
//     markdown: renderReleaseMarkdown(data),
//   };
// }

// export async function confirmPlan(plan: ReleasePlan): Promise<number | null> {
//   console.log(`release: ${versionToStr(plan.prev)} => ${plan.next}`);
//   if (plan.markdown !== "") {
//     console.log(plan.markdown.trimEnd());
//   }
//   console.log("release: final checklist:");
//   for (const item of FINAL_CHECKLIST) {
//     console.log(`release:   - ${item}`);
//   }

//   const answer = (await ask(`release ${plan.next}? [N/y]`)).trim().toLowerCase();
//   if (answer !== "y") {
//     console.log("release: aborted");
//     return 1;
//   }
//   return null;
// }
