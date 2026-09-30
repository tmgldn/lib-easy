import { mkdir as fsMkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * A disposable directory tree for integration tests: `mkdtemp` under `os.tmpdir()`,
 * a template writer, and teardown.
 */
export interface Fixture {
  /** Absolute path of the fixture root. */
  readonly root: string;
  /** Absolute path for a path relative to the fixture root. */
  path(relativePath: string): string;
  /** Creates directories for the relative path, like `mkdir -p`. */
  mkdir(relativePath: string): Promise<string>;
  /** Writes a file at the relative path, creating parent directories. */
  write(relativePath: string, content: string): Promise<string>;
  /** Writes a template: relative path to file content. Parents are created. */
  writeTree(tree: Record<string, string>): Promise<void>;
  /** Removes the whole fixture directory. */
  remove(): Promise<void>;
}

export async function createFixture(prefix = "lib-easy-fixture-"): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const path = (relativePath: string): string => join(root, relativePath);
  const mkdir = async (relativePath: string): Promise<string> => {
    const absolute = path(relativePath);
    await fsMkdir(absolute, { recursive: true });
    return absolute;
  };
  const write = async (relativePath: string, content: string): Promise<string> => {
    const absolute = path(relativePath);
    await fsMkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
    return absolute;
  };
  const writeTree = async (tree: Record<string, string>): Promise<void> => {
    for (const [relativePath, content] of Object.entries(tree)) {
      await write(relativePath, content);
    }
  };
  const remove = async (): Promise<void> => {
    await rm(root, { recursive: true, force: true });
  };
  return { root, path, mkdir, write, writeTree, remove };
}
