import { existsSync } from "node:fs";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { buildProject } from "./build/build.ts";
import { installHooks } from "./git/hooks.ts";
import { libEasyRoot } from "./init/init.ts";
import { errorMessage } from "./util/out.ts";

/**
 * Development bootstrap for the lib-easy repository itself, run by the
 * `postinstall` script. A shipped lib-easy package has no `lib/` source, so
 * this is a no-op when installed as a dependency.
 *
 * - builds dist/ with the freshly installed tsc
 * - links node_modules/lib-easy to the repo (so hooks and configs resolve)
 * - links node_modules/.bin/lib-easy to the generated bin (so npm run dev/build work)
 * - installs the git hooks via core.hooksPath
 */
async function main(): Promise<void> {
  const root = libEasyRoot();
  if (!existsSync(join(root, "lib", "cli", "run.ts"))) {
    return;
  }
  if (!existsSync(join(root, "dist", "bin", "lib-easy.js"))) {
    await buildProject(root);
  }

  const selfLink = join(root, "node_modules", "lib-easy");
  if (!existsSync(selfLink)) {
    await mkdir(join(root, "node_modules"), { recursive: true });
    await symlink(root, selfLink, "dir");
  }

  const binLink = join(root, "node_modules", ".bin", "lib-easy");
  if (!existsSync(binLink)) {
    await mkdir(join(root, "node_modules", ".bin"), { recursive: true });
    await symlink(join(root, "dist", "bin", "lib-easy.js"), binLink, "file");
  }

  await installHooks(root);
}

main().catch((error: unknown) => {
  process.stderr.write(`lib-easy bootstrap failed: ${errorMessage(error)}\n`);
  process.exitCode = 1;
});
