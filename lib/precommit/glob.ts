/**
 * Glob matching and shell escaping for the pre-commit staged-file runner,
 * absorbing lint-time's approach: a tiny glob dialect (no third-party
 * matchers) and POSIX single-quote escaping.
 */

/** Glob features: `**` globstar (whole path segment), `*` wildcard, `{a,b}` sets. */
export function globToRegex(glob: string): RegExp {
  return new RegExp(`^${globToPattern(glob)}$`);
}

function globToPattern(glob: string): string {
  let pattern = "";
  let index = 0;
  while (index < glob.length) {
    const char = glob[index] ?? "";
    const next = glob[index + 1] ?? "";
    if (char === "*") {
      const atSegmentStart = index === 0 || glob[index - 1] === "/";
      const afterGlobstar = glob.slice(index + 2);
      const isGlobstar =
        next === "*" && atSegmentStart && (afterGlobstar === "" || afterGlobstar.startsWith("/"));
      if (isGlobstar) {
        // A globstar also swallows a following "/", so "**/x" matches "x" at the root.
        pattern += ".*";
        index += 2;
        if (glob[index] === "/") {
          index += 1;
        }
      } else {
        pattern += "[^/]*";
        index += 1;
      }
    } else if (char === "{") {
      const end = glob.indexOf("}", index + 1);
      if (end === -1) {
        pattern += escapeForRegex(char);
        index += 1;
      } else {
        const alternatives = glob
          .slice(index + 1, end)
          .split(",")
          .map((alternative) => globToPattern(alternative));
        pattern += `(?:${alternatives.join("|")})`;
        index = end + 1;
      }
    } else {
      pattern += escapeForRegex(char);
      index += 1;
    }
  }
  return pattern;
}

const REGEX_SPECIALS = /[\\^$.+?()[\]{}|]/g;
const SHELL_UNSAFE = /[^\w/:=-]/;

function escapeForRegex(char: string): string {
  return char.replace(REGEX_SPECIALS, (special) => `\\${special}`);
}

/** Escapes a single argument for a POSIX shell, using single quotes. */
export function shellEscape(arg: string): string {
  if (!SHELL_UNSAFE.test(arg)) {
    return arg;
  }
  return `'${arg.replaceAll("'", "'\\''")}'`;
}
