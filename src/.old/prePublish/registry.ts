// import { lookup } from "node:dns/promises";
// import { capture, runAttached } from "../../util/spawn.ts";
// import { strToVersion, type Version } from "../util/version.ts";

// export interface PublishedVersion {
//   /** The latest version on the registry, or null when never published. */
//   version: Version | null;
//   warning?: string;
// }

// export interface RegistryOwnership {
//   /** True when the current npm user may publish the package. */
//   owned: boolean;
//   /** A hard problem that must refuse the release, e.g. no npm login. */
//   error?: string;
//   /** A soft problem logged as a warning, e.g. no network. */
//   warning?: string;
// }

// async function isOnline(): Promise<boolean> {
//   try {
//     await lookup("registry.npmjs.org");
//     return true;
//   } catch {
//     return false;
//   }
// }

// export async function resolvePublishedVersion(name: string): Promise<PublishedVersion> {
//   const result = capture("npm", ["show", name, "version"]);
//   if (result.status === 0) {
//     const version = strToVersion(result.stdout.trim());
//     if (version !== null) {
//       return { version };
//     }
//   }
//   if (await isOnline()) {
//     return { version: null };
//   }
//   return {
//     version: null,
//     warning: "could not reach the npm registry; treating the package as never published",
//   };
// }

// export async function resolveRegistryOwnership(name: string): Promise<RegistryOwnership> {
//   const user = capture("npm", ["whoami"]);
//   if (user.status !== 0) {
//     if (await isOnline()) {
//       return { owned: false, error: "not logged into npm; run npm login before releasing" };
//     }
//     return {
//       owned: true,
//       warning: "could not reach the npm registry; skipping the ownership check",
//     };
//   }
//   const owners = capture("npm", ["owner", "ls", name]);
//   if (owners.status !== 0) {
//     if (await isOnline()) {
//       return {
//         owned: false,
//         error: `could not read the owners of "${name}" on the npm registry`,
//       };
//     }
//     return {
//       owned: true,
//       warning: "could not reach the npm registry; skipping the ownership check",
//     };
//   }
//   const listed = owners.stdout
//     .split("\n")
//     .map((line) => line.split("<")[0])
//     .map((owner) => (owner ?? "").trim().toLowerCase())
//     .filter((owner) => owner !== "");
//   return { owned: listed.includes(user.stdout.trim().toLowerCase()) };
// }

// export async function npmAudit(): Promise<void> {
//   const code = await runAttached("npm", ["audit"]);
//   if (code !== 0) {
//     throw new Error("npm audit reported problems");
//   }
// }
