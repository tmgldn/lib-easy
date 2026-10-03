import {
  installedLibEasyVersion,
  pendingMigrations,
  projectTemplateOptions,
  runPendingMigrations,
  updateDependencyRange,
} from "../upgrade/migrations.ts";
import { printLine } from "../util/out.ts";
import { libEasyVersion } from "../util/self.ts";
import { processStreams, type Streams } from "../util/streams.ts";

/** `lib-easy upgrade`: upgrades the dependency range and runs pending migrations. */
export async function runCommand(streams: Streams = processStreams): Promise<number> {
  const root = process.cwd();
  const installed = await installedLibEasyVersion(root);
  if (installed === null) {
    printLine("upgrade: no lib-easy dependency found in package.json", streams);
    return 1;
  }
  const latest = libEasyVersion();
  const options = await projectTemplateOptions(root);
  const pending = await pendingMigrations(installed, latest);
  if (pending.length === 0) {
    printLine(`upgrade: lib-easy ${installed} is up to date, no migrations needed`, streams);
    return 0;
  }
  for (const migration of pending) {
    printLine(
      `upgrade: applying migration for ${migration.version}: ${migration.description}`,
      streams,
    );
  }
  const notes = await runPendingMigrations(root, installed, latest, options);
  for (const note of notes) {
    printLine(`upgrade: ${note}`, streams);
  }
  const updated = await updateDependencyRange(root, latest);
  if (!updated) {
    printLine("upgrade: could not update the dependency range", streams);
    return 1;
  }
  printLine(`upgrade: lib-easy dependency range updated to ^${latest}`, streams);
  printLine("upgrade: run `npm install` to fetch the new version", streams);
  return 0;
}
