import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { parseFiles } from "./parse.ts";

// Never entered by the walk: dependencies and tool output.
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "coverage"]);
const cliEntryFile = /^cli\/[^/]+\.ts$/;

interface Walked {
  files: string[];
  dirs: string[];
}

async function walk(root: string, subdir = ""): Promise<Walked> {
  const files: string[] = [];
  const dirs: string[] = [];
  const entries = await readdir(join(root, subdir), { withFileTypes: true });
  for (const entry of entries) {
    const relative = subdir === "" ? entry.name : `${subdir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        dirs.push(relative);
        // biome-ignore lint/performance/noAwaitInLoops: the walk is depth-first, nested results interleave in readdir order
        const nested = await walk(root, relative);
        files.push(...nested.files);
        dirs.push(...nested.dirs);
      }
    } else {
      files.push(relative);
    }
  }
  return { files, dirs };
}

/** The problems with cli entrypoints holding more than `export ... from` statements. */
async function cliEntryProblems(root: string, cliEntryPoints: string[]): Promise<string[]> {
  const problems: string[] = [];
  const absolutePaths = cliEntryPoints.map((file) => join(root, file));
  const parsed = await parseFiles(absolutePaths);
  for (const [index, file] of cliEntryPoints.entries()) {
    const parsedFile = parsed.get(absolutePaths[index] ?? "");
    if (parsedFile) {
      for (const statement of parsedFile.statements) {
        if (!statement.isExportFrom) {
          problems.push(
            `${file}: only "export ... from" statements are allowed, found ${statement.kindName}`,
          );
        }
      }
    }
  }
  return problems;
}

/**
 * Enforces the lib-easy repository layout. Returns a list of problems,
 * empty when the layout is clean.
 *
 * - `cli/*.ts` files contain only `export from` statements
 * - test files match `lib/**` + `*.test.ts` — no tests elsewhere
 * - no `.scripts` folders exist
 * - at least one entrypoint exists between cli/ and lib/
 */
export async function checkLayout(root: string): Promise<string[]> {
  const problems: string[] = [];
  const { files, dirs } = await walk(root);

  for (const dir of dirs) {
    if (dir === ".scripts" || dir.includes("/.scripts")) {
      problems.push(`${dir}: .scripts folders are not allowed; their logic belongs in lib-easy`);
    }
  }

  const cliEntryPoints = files.filter((file) => cliEntryFile.test(file));
  const libFiles = files.filter((file) => file.startsWith("lib/") && file.endsWith(".ts"));
  if (cliEntryPoints.length + libFiles.length === 0) {
    problems.push("no entrypoint found: add cli/*.ts or lib/*.ts");
  }

  for (const file of files) {
    if (file.endsWith(".test.ts") && !file.startsWith("lib/")) {
      problems.push(`${file}: test files must live under lib/ and match lib/**/*.test.ts`);
    }
  }

  problems.push(...(await cliEntryProblems(root, cliEntryPoints)));

  return problems;
}
