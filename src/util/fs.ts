import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";

export const getDirContentsMap = async (dirPath: string) =>
  (await readdir(dirPath, { withFileTypes: true })).reduce<Map<string, Dirent>>((map, dirent) => {
    map.set(dirent.name, dirent);
    return map;
  }, new Map());

export const readDirRecursive = async (dirPath: string) => {
  const relPaths: string[] = [];
  await Promise.all(
    (await readdir(dirPath, { withFileTypes: true })).map(async (dirent) => {
      if (dirent.isFile()) {
        relPaths.push(`${dirPath}/${dirent.name}`);
      } else if (dirent.isDirectory()) {
        relPaths.push(...(await readDirRecursive(`${dirPath}/${dirent.name}`)));
      }
    }),
  );
  return relPaths;
};
