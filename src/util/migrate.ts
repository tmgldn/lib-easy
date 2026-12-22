/** Legacy (pre-1.0) README source placeholder, e.g. XZX_PACKAGE_NAME_ZXZ. Non-global: safe for .test(). */
export const LEGACY_SOURCE_REGEX = /XZX_[A-Z]+(?:_[A-Z]+)*_ZXZ/;

const LEGACY_SOURCE_REGEX_GLOBAL = /XZX_([A-Z]+(?:_[A-Z]+)*)_ZXZ/g;

/**
 * Migrate README source text from the legacy XZX_..._ZXZ delimiters to the current
 * DYN_..._DYN delimiters. Variable names are unchanged, so this is a pure delimiter
 * swap: idempotent and length-preserving. Returns whether anything changed.
 */
export function migrateSourceText(text: string): { text: string; migrated: boolean } {
  const migrated = LEGACY_SOURCE_REGEX.test(text);
  return { text: text.replace(LEGACY_SOURCE_REGEX_GLOBAL, "DYN_$1_DYN"), migrated };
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
