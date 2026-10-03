import { basename } from "node:path";
import { installHooks } from "../git/hooks.ts";
import { ensureGitRepo } from "../git/repo.ts";
import { initProject } from "../init/init.ts";
import { validateNpmName } from "../init/npmName.ts";
import { printLine } from "../util/out.ts";
import { libEasyVersion } from "../util/self.ts";
import { runAttached } from "../util/spawn.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy init`: initialises a lib project in the current directory. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  const root = process.cwd();
  const name = basename(root);
  const validation = validateNpmName(name);
  if (!validation.valid) {
    for (const error of validation.errors) {
      printLine(`init: invalid package name "${name}": ${error}`, streams);
    }
    return 1;
  }
  const written = await initProject(root, { name, libEasyVersion: libEasyVersion() });
  for (const file of written) {
    printLine(`init: created ${file}`, streams);
  }
  if (written.length === 0) {
    printLine("init: nothing to do, all files already exist", streams);
  }
  const repo = ensureGitRepo(root);
  if (repo.created) {
    printLine("init: created a git repository on branch main", streams);
  } else if (repo.gitError !== undefined) {
    printLine(`init: could not create a git repository: ${repo.gitError}`, streams);
  }
  const hooks = await installHooks(root);
  for (const hook of hooks.written) {
    printLine(`init: created ${hook}`, streams);
  }
  if (hooks.hooksPathConfigured) {
    printLine("init: git core.hooksPath points at the generated hooks", streams);
  } else {
    printLine(
      `init: could not set core.hooksPath: ${hooks.gitError ?? "git not available"}`,
      streams,
    );
  }
  printLine("init: running npm install", streams);
  const install = await runAttached("npm", ["install"], { cwd: root, streams });
  if (install !== 0) {
    printLine("init: npm install failed", streams);
    return 1;
  }
  printLine("init: done", streams);
  return 0;
}
