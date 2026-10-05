/**
 * Glob matching and shell escaping for the preCommit staged-file runner,
 * absorbing lint-time's approach: a tiny glob dialect (no third-party
 * matchers) and POSIX single-quote escaping.
 */

/** Glob features: `**` globstar (whole path segment), `*` wildcard, `{a,b}` sets. */
export function globToRegex(glob: string): RegExp {
  return new RegExp(`^${globToPattern(glob)}$`);
}

/** The pattern slice and the position after it: one branch of the glob dialect. */
type GlobChunk = [pattern: string, nextIndex: number];

/** The `*`/`**` segment: `**` spans whole path segments, `*` stays within one. */
function starChunk(glob: string, index: number): GlobChunk {
  const next = glob[index + 1] ?? "";
  const atSegmentStart = index === 0 || glob[index - 1] === "/";
  const afterGlobstar = glob.slice(index + 2);
  const isGlobstar =
    next === "*" && atSegmentStart && (afterGlobstar === "" || afterGlobstar.startsWith("/"));
  if (!isGlobstar) {
    return ["[^/]*", index + 1];
  }
  // A globstar also swallows a following "/", so "**/x" matches "x" at the root.
  const followingSlash = glob[index + 2] === "/" ? 1 : 0;
  return [".*", index + 2 + followingSlash];
}

/** The `{a,b}` set, as a non-capturing group; a lone `{` is a literal. */
function braceChunk(glob: string, index: number): GlobChunk {
  const end = glob.indexOf("}", index + 1);
  if (end === -1) {
    return [escapeForRegex(glob[index] ?? ""), index + 1];
  }
  const alternatives = glob
    .slice(index + 1, end)
    .split(",")
    .map((alternative) => globToPattern(alternative));
  return [`(?:${alternatives.join("|")})`, end + 1];
}

function globToPattern(glob: string): string {
  let pattern = "";
  let index = 0;
  while (index < glob.length) {
    const char = glob[index] ?? "";
    if (char === "*") {
      const [addition, nextIndex] = starChunk(glob, index);
      pattern += addition;
      index = nextIndex;
    } else if (char === "{") {
      const [addition, nextIndex] = braceChunk(glob, index);
      pattern += addition;
      index = nextIndex;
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
