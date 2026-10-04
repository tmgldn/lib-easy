/**
 * The license banner: the comment pub-time injects into built entrypoints
 * and bins, so published files carry their licence even when separated from
 * the repository.
 */

import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PackageJsonLike } from "../sync/findings.ts";

function authorString(author: PackageJsonLike["author"]): string {
  if (typeof author === "string") {
    return author;
  }
  if (author === undefined) {
    return "";
  }
  return [
    author.name ?? "",
    author.email === undefined ? "" : `<${author.email}>`,
    author.url === undefined ? "" : `(${author.url})`,
  ]
    .filter((part) => part !== "")
    .join(" ");
}

/** The license banner comment pub-time injects into built entrypoints. */
export function bannerComment(pkg: PackageJsonLike): string {
  const parts = [
    pkg.name ?? "",
    authorString(pkg.author),
    pkg.license === undefined ? "" : `@license ${pkg.license}`,
  ];
  return `/**! ${parts.filter((part) => part !== "").join(" | ")} */`;
}

/** Injects the banner into one built file when it is missing; true when written. */
async function injectBanner(root: string, relative: string, banner: string): Promise<boolean> {
  const path = join(root, relative.startsWith("./") ? relative.slice(2) : relative);
  if (!existsSync(path)) {
    return false;
  }
  const contents = readFileSync(path, "utf8");
  if (contents.includes(banner)) {
    return false;
  }
  const firstNewline = contents.indexOf("\n");
  const firstLine = firstNewline === -1 ? contents : contents.slice(0, firstNewline);
  const rest = firstNewline === -1 ? "" : contents.slice(firstNewline + 1);
  const updated = firstLine.startsWith("#!")
    ? `${firstLine}\n${banner}\n${rest}`
    : `${banner}\n${contents}`;
  await writeFile(path, updated);
  return true;
}

/** Prepends the license banner to the built entrypoints and bins. */
export async function injectBanners(root: string, pkg: PackageJsonLike): Promise<string[]> {
  const banner = bannerComment(pkg);
  const targets = new Set<string>();
  const mainExport = (pkg.exports as Record<string, unknown> | undefined)?.["."];
  if (typeof mainExport === "string") {
    targets.add(mainExport);
  }
  for (const binPath of Object.values(pkg.bin ?? {})) {
    if (typeof binPath === "string") {
      targets.add(binPath);
    }
  }
  const injected = await Promise.all(
    [...targets].map(async (relative) =>
      (await injectBanner(root, relative, banner)) ? relative : null,
    ),
  );
  return injected.filter((relative): relative is string => relative !== null);
}
