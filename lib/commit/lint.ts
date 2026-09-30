/**
 * Conventional commit message linting with positions, absorbing the msg-time
 * rule set: a fixed list of valid types, noun-only scopes, exactly one space
 * after the colon, and an empty line after the header. Errors carry line and
 * column positions so hook output can point at the exact problem.
 */

export interface LintError {
  message: string;
  line: number;
  colStart: number;
  colEnd: number;
}

export const VALID_COMMIT_TYPES = [
  "build",
  "chore",
  "ci",
  "docs",
  "feat",
  "fix",
  "perf",
  "refactor",
  "revert",
  "style",
  "test",
] as const;

const VALID_TYPES_SET = new Set<string>(VALID_COMMIT_TYPES);

const HEADER_PATTERN = /^([^!(:]*)((?:\([^)]+\))?)(!?)(:?)(.*)$/;
/** A scope is word-like: letters (digits allowed after the first letter) joined by space/_/'/- separators. */
const NOUN_PATTERN = /^\p{L}[\p{L}\p{N}]*([ _'-]\p{L}[\p{L}\p{N}]*)*$/u;

const VALID_TYPES_HELP = VALID_COMMIT_TYPES.join(" ");

/** Lints a full commit message; an empty result means the message is valid. */
export function lintCommitMessage(message: string): LintError[] {
  const normalized = message.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  const lines = normalized.split("\n");
  const firstLine = lines[0] ?? "";
  if (firstLine.trim().length === 0) {
    return [{ message: "commit message is empty", line: 0, colStart: 0, colEnd: 0 }];
  }

  const match = HEADER_PATTERN.exec(firstLine);
  if (match === null) {
    return [
      {
        message: "commit does not follow the Conventional Commits standard",
        line: 0,
        colStart: 0,
        colEnd: firstLine.length,
      },
    ];
  }
  const [full, type = "", scope = "", , colon = "", description = ""] = match;

  if (colon === "") {
    return [
      {
        message: "commit does not follow the Conventional Commits standard",
        line: 0,
        colStart: 0,
        colEnd: firstLine.length,
      },
    ];
  }
  if (!VALID_TYPES_SET.has(type)) {
    return [
      {
        message: `commit should start with a valid commit type\n  valid ones:\n    ${VALID_TYPES_HELP}`,
        line: 0,
        colStart: 0,
        colEnd: type.length,
      },
    ];
  }
  if (scope !== "" && !NOUN_PATTERN.test(scope.slice(1, -1))) {
    return [
      {
        message: "commit message (scope) is not a valid noun",
        line: 0,
        colStart: type.length + 1,
        colEnd: type.length + scope.length - 1,
      },
    ];
  }
  if (description.length === 0) {
    return [
      {
        message: "commit message needs a description after the colon",
        line: 0,
        colStart: full.length,
        colEnd: full.length,
      },
    ];
  }
  if (description[0] !== " ") {
    return [
      {
        message: "commit message needs a space after the colon",
        line: 0,
        colStart: full.length - description.length,
        colEnd: full.length - description.length,
      },
    ];
  }
  if (description[1] === " ") {
    let numberOfSpaces = 2;
    while (description[numberOfSpaces] === " ") {
      numberOfSpaces += 1;
    }
    return [
      {
        message: "commit message needs only 1 space after the colon",
        line: 0,
        colStart: full.length - description.length + 1,
        colEnd: full.length - description.length + numberOfSpaces,
      },
    ];
  }
  const secondLine = lines[1] ?? "";
  if (secondLine.length > 0) {
    return [
      {
        message: "line after commit header must be empty",
        line: 1,
        colStart: 0,
        colEnd: secondLine.length,
      },
    ];
  }
  return [];
}

/** Renders lint errors as human-readable `line:col message` lines. */
export function formatLintErrors(errors: LintError[]): string {
  return errors
    .map((error) => `${error.line + 1}:${error.colStart + 1} ${error.message}`)
    .join("\n");
}
