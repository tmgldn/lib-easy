/** Legacy (pre-1.0) README source placeholder, e.g. XZX_PACKAGE_NAME_ZXZ. Non-global: safe for .test(). */
export const LEGACY_SOURCE_REGEX = /XZX_[A-Z]+(?:_[A-Z]+)*_ZXZ/;

const LEGACY_SOURCE_REGEX_GLOBAL = /XZX_([A-Z]+(?:_[A-Z]+)*)_ZXZ/g;
const STOCK_INTRO_OLD =
  "\n\n`DYN_PACKAGE_NAME_DYN` ...\n\n<!-- e.g. quick intro, v brief motivation -->";
const STOCK_INTRO_NEW = "\n\n<!-- e.g. quick intro, v brief motivation -->";
const STOCK_EXAMPLE_OLD = "## Example\n\n<!-- Manually add example code block here! -->";
const STOCK_EXAMPLE_NEW = "<!--\n## Example\n\nManually add example code block here!\n-->";
const LEGACY_NODE_ENGINE = "^20.11.0 || >=21.2.0";
const CURRENT_NODE_ENGINE = "^22.18.0 || >=23.6.0";

/**
 * Migrate README source from the stock v0 form to the stock v1 form: swap legacy
 * delimiters, remove the stock dynamic-package tagline, and patch the stock Example
 * HTML comment. Only exact stock-generated blocks are changed; custom prose is preserved.
 * The transformation is idempotent.
 */
export function migrateSourceText(text: string): { text: string; migrated: boolean } {
  const migratedText = text
    .replace(LEGACY_SOURCE_REGEX_GLOBAL, "DYN_$1_DYN")
    .replace(STOCK_INTRO_OLD, STOCK_INTRO_NEW)
    .replace(STOCK_EXAMPLE_OLD, STOCK_EXAMPLE_NEW);
  return { text: migratedText, migrated: migratedText !== text };
}

/** Migrate the exact stock-v0 JSDoc licence line, using the metadata substituted at init. */
export function migrateStockIndexText(
  text: string,
  pkgJson: Record<string, unknown> | null,
): { text: string; migrated: boolean } {
  if (pkgJson === null || typeof pkgJson.name !== "string") {
    return { text, migrated: false };
  }
  const author = pkgJson.author;
  if (typeof author !== "object" || author === null || Array.isArray(author)) {
    return { text, migrated: false };
  }
  const { name, email } = author as Record<string, unknown>;
  if (typeof name !== "string" || typeof email !== "string") {
    return { text, migrated: false };
  }
  const oldLine = ` * You @license CC-BY-4.0 ${pkgJson.name} from ${name} <${email}>.`;
  const newLine = ` * ${pkgJson.name} @license CC-BY-4.0 ${name} <${email}>.`;
  const migratedText = text.replace(oldLine, newLine);
  return { text: migratedText, migrated: migratedText !== text };
}

/** Update only the exact stock-v0 Node engine range; custom support policy is preserved. */
export function migrateNodeEngine(pkgJson: Record<string, unknown>): boolean {
  const engines = pkgJson.engines;
  if (typeof engines !== "object" || engines === null || Array.isArray(engines)) {
    return false;
  }
  const record = engines as Record<string, unknown>;
  if (record.node !== LEGACY_NODE_ENGINE) {
    return false;
  }
  record.node = CURRENT_NODE_ENGINE;
  return true;
}

/** Pre-v1 top-level hook command names, mapped to their namespaced v1 forms. */
const LEGACY_HOOK_COMMANDS: Record<string, string> = {
  prePublish: "npm-hook prepublishOnly",
  prePush: "git-hook pre-push",
  preCommit: "git-hook pre-commit",
  commitMsg: "git-hook commit-msg",
};

const LEGACY_HOOK_COMMAND_REGEX = /\b(le|lib-easy) (prePublish|prePush|preCommit|commitMsg)\b/g;

/** Rewrite pre-v1 hook command invocations inside a package.json script value. */
export function migrateScriptValue(value: string): string {
  return value.replace(LEGACY_HOOK_COMMAND_REGEX, (_match, bin: string, command: string) => {
    return `${bin} ${LEGACY_HOOK_COMMANDS[command] ?? command}`;
  });
}
