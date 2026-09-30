import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { installHooks } from "../git/hooks.ts";
import { initProject, libEasyRoot, linkSelfInto } from "../init/init.ts";
import { validateNpmName } from "../init/npmName.ts";
import { errorMessage, printLine } from "../util/out.ts";

async function installedVersion(): Promise<string> {
  const packageJson = await readFile(join(libEasyRoot(), "package.json"), "utf8");
  const parsed = JSON.parse(packageJson) as { version?: string };
  return parsed.version ?? "0.0.0";
}

/** `lib-easy init`: initialises a lib project in the current directory. */
export async function runCommand(args: string[]): Promise<number> {
  const root = process.cwd();
  const nameIndex = args.indexOf("--name");
  const explicitName = nameIndex >= 0 ? args[nameIndex + 1] : undefined;
  const name = explicitName ?? basename(root);
  const validation = validateNpmName(name);
  if (!validation.valid) {
    for (const error of validation.errors) {
      printLine(`init: invalid package name "${name}": ${error}`);
    }
    return 1;
  }
  const version = await installedVersion();
  const written = await initProject(root, { name, libEasyVersion: version });
  for (const file of written) {
    printLine(`init: created ${file}`);
  }
  if (written.length === 0) {
    printLine("init: nothing to do, all files already exist");
  }
  try {
    await linkSelfInto(root);
    printLine("init: linked node_modules/lib-easy to the running package");
  } catch (error) {
    printLine(`init: could not link node_modules/lib-easy: ${errorMessage(error)}`);
  }
  const hooks = await installHooks(root);
  for (const hook of hooks.written) {
    printLine(`init: created ${hook}`);
  }
  if (hooks.hooksPathConfigured) {
    printLine("init: git core.hooksPath points at the generated hooks");
  } else {
    printLine(`init: could not set core.hooksPath: ${hooks.gitError ?? "git not available"}`);
  }
  printLine("init: run `npm install` to install dependencies");
  return 0;
}
