// import { existsSync, readFileSync } from "node:fs";
// import { writeFile } from "node:fs/promises";
// import type { PackageJsonLike } from "../sync/findings.ts";

// function authorString(author: PackageJsonLike["author"]): string {
//   if (typeof author === "string") {
//     return author;
//   }
//   if (author === undefined) {
//     return "";
//   }
//   return [
//     author.name ?? "",
//     author.email === undefined ? "" : `<${author.email}>`,
//     author.url === undefined ? "" : `(${author.url})`,
//   ]
//     .filter((part) => part !== "")
//     .join(" ");
// }

// function bannerComment(pkg: PackageJsonLike): string {
//   const parts = [
//     pkg.name ?? "",
//     authorString(pkg.author),
//     pkg.licence === undefined ? "" : `@licence ${pkg.licence}`,
//   ];
//   return `/**! ${parts.filter((part) => part !== "").join(" | ")} */`;
// }

// async function injectBanner(relative: string, banner: string): Promise<boolean> {
//   const path = relative.startsWith("./") ? relative.slice(2) : relative;
//   if (!existsSync(path)) {
//     return false;
//   }
//   const contents = readFileSync(path, "utf8");
//   if (contents.includes(banner)) {
//     return false;
//   }
//   const firstNewline = contents.indexOf("\n");
//   const firstLine = firstNewline === -1 ? contents : contents.slice(0, firstNewline);
//   const rest = firstNewline === -1 ? "" : contents.slice(firstNewline + 1);
//   const updated = firstLine.startsWith("#!")
//     ? `${firstLine}\n${banner}\n${rest}`
//     : `${banner}\n${contents}`;
//   await writeFile(path, updated);
//   return true;
// }

// export async function injectBanners(pkg: PackageJsonLike): Promise<string[]> {
//   const banner = bannerComment(pkg);
//   const targets = new Set<string>();
//   const mainExport = (pkg.exports as Record<string, unknown> | undefined)?.["."];
//   if (typeof mainExport === "string") {
//     targets.add(mainExport);
//   }
//   for (const binPath of Object.values(pkg.bin ?? {})) {
//     if (typeof binPath === "string") {
//       targets.add(binPath);
//     }
//   }
//   const injected = await Promise.all(
//     [...targets].map(async (relative) =>
//       (await injectBanner(relative, banner)) ? relative : null,
//     ),
//   );
//   return injected.filter((relative): relative is string => relative !== null);
// }
