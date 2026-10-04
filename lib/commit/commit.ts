/**
 * The one conventional-commit grammar, pure string work. The header follows
 * the strict rule set (a fixed list of valid types, noun-only scopes, a
 * single space after the colon, an empty line after the header); the body
 * and footers follow Conventional Commits 1.0.0. `parseCommitMessage`
 * returns the parsed commit plus positioned problems in a single pass: the
 * commitMsg hook renders the problems, the release flow classifies the
 * commit, and the changelog renders its entries from this one source.
 *
 * Footers are the last paragraph of the message. A footer line is
 * `<token>: <value>` or `<token> #<value>`; a token uses dashes instead of
 * spaces, except for the special `BREAKING CHANGE` token. A footer-like line
 * inside a body paragraph stays body text.
 */

export interface CommitFooter {
  token: string;
  value: string;
}

export interface ParsedCommit {
  type: string;
  scope: string | null;
  breaking: boolean;
  description: string;
  body: string | null;
  footers: CommitFooter[];
}

export interface CommitProblem {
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
const VALID_TYPES_HELP = VALID_COMMIT_TYPES.join(" ");

const LOOSE_HEADER_PATTERN = /^([a-zA-Z0-9]+)(?:\(([^()]*)\))?(!?):(.*)$/;
/** A scope is word-like: letters (digits allowed after the first letter) joined by space/_/'/- separators. */
const NOUN_PATTERN = /^\p{L}[\p{L}\p{N}]*([ _'-]\p{L}[\p{L}\p{N}]*)*$/u;
/** Footer token: dashes instead of spaces, or the special BREAKING CHANGE forms. */
const FOOTER_START_PATTERN = /^(BREAKING CHANGE|BREAKING-CHANGE|[a-zA-Z0-9-]+)(: | #)(.*)$/;
const LEADING_SPACES = /^ +/;
const CRLF = /\r\n/g;
const TRAILING_NEWLINES = /\n+$/;
const LEADING_NEWLINES = /^\n+/;

function problem(message: string, line: number, colStart: number, colEnd: number): CommitProblem[] {
  return [{ message, line, colStart, colEnd }];
}

interface HeaderPieces {
  type: string;
  scope: string | null;
  breaking: boolean;
  description: string;
}

/** The problem with an invalid commit type, or null when the type is valid. */
function typeProblem(type: string): CommitProblem[] | null {
  if (VALID_TYPES_SET.has(type)) {
    return null;
  }
  return problem(
    `commit should start with a valid commit type\n  valid ones:\n    ${VALID_TYPES_HELP}`,
    0,
    0,
    type.length,
  );
}

/** The problem with the scope in parentheses, or null when it is valid or absent. */
function scopeProblem(type: string, rawScope: string | undefined): CommitProblem[] | null {
  if (rawScope === undefined) {
    return null;
  }
  if (rawScope.trim() === "") {
    return problem("scope in parentheses must not be empty", 0, type.length + 1, type.length + 1);
  }
  if (!NOUN_PATTERN.test(rawScope)) {
    return problem(
      "commit message (scope) is not a valid noun",
      0,
      type.length + 1,
      type.length + rawScope.length + 1,
    );
  }
  return null;
}

/** The problem with the text after the colon, or null when it is valid. */
function afterColonProblem(header: string, afterColon: string): CommitProblem[] | null {
  if (afterColon === "") {
    return problem(
      "commit message needs a description after the colon",
      0,
      header.length,
      header.length,
    );
  }
  if (!afterColon.startsWith(" ")) {
    return problem(
      "commit message needs a space after the colon",
      0,
      header.length - afterColon.length,
      header.length - afterColon.length,
    );
  }
  if (afterColon[1] === " ") {
    const spaces = LEADING_SPACES.exec(afterColon)?.[0].length ?? 2;
    return problem(
      "commit message needs only 1 space after the colon",
      0,
      header.length - afterColon.length + 1,
      header.length - afterColon.length + spaces,
    );
  }
  return null;
}

/** Reads the header under the strict rule set, with positioned problems. */
function readHeader(header: string): { pieces: HeaderPieces | null; problems: CommitProblem[] } {
  const loose = LOOSE_HEADER_PATTERN.exec(header);
  if (loose === null) {
    return {
      pieces: null,
      problems: problem(
        "commit does not follow the Conventional Commits standard",
        0,
        0,
        header.length,
      ),
    };
  }
  const type = loose[1] ?? "";
  const [, , rawScope] = loose;
  const breaking = loose[3] === "!";
  const afterColon = loose[4] ?? "";
  const failure =
    typeProblem(type) ?? scopeProblem(type, rawScope) ?? afterColonProblem(header, afterColon);
  if (failure !== null) {
    return { pieces: null, problems: failure };
  }
  const description = afterColon.slice(1);
  if (description.trim() === "") {
    return {
      pieces: null,
      problems: problem(
        "commit message needs a description after the colon",
        0,
        header.length,
        header.length,
      ),
    };
  }
  return {
    pieces: { type, scope: rawScope === undefined ? null : rawScope, breaking, description },
    problems: [],
  };
}

function matchesFooterStart(line: string): CommitFooter | null {
  const match = FOOTER_START_PATTERN.exec(line);
  if (match === null) {
    return null;
  }
  const token = match[1] ?? "";
  const separator = match[2] ?? "";
  const rest = match[3] ?? "";
  if (separator === " #") {
    return { token, value: `#${rest}` };
  }
  return { token, value: rest };
}

/**
 * Splits the message below the header into its footers and body lines: the
 * last paragraph is the footer block when its first line looks like a footer,
 * and a footer-like line inside a body paragraph stays body text. Multi-line
 * footer values keep their lines joined into the one footer they continue.
 */
function readFooters(rest: string[]): { footers: CommitFooter[]; bodyLines: string[] } {
  // The last paragraph is the footer block when its first line looks like a footer.
  let lastParagraphStart = rest.length;
  for (let index = rest.length - 1; index >= 0 && (rest[index] ?? "").trim() !== ""; index -= 1) {
    lastParagraphStart = index;
  }
  const footerLines = rest.slice(lastParagraphStart);
  const first = matchesFooterStart(footerLines[0] ?? "");
  if (first === null) {
    return { footers: [], bodyLines: rest };
  }
  const footers: CommitFooter[] = [];
  let current = first;
  for (const line of footerLines.slice(1)) {
    const started = matchesFooterStart(line);
    if (started === null) {
      current = { token: current.token, value: `${current.value}\n${line}` };
    } else {
      footers.push(current);
      current = started;
    }
  }
  footers.push(current);
  const bodyLines = rest.slice(0, lastParagraphStart);
  while (bodyLines.length > 0 && (bodyLines.at(-1) ?? "").trim() === "") {
    bodyLines.pop();
  }
  return { footers, bodyLines };
}

/**
 * Parses a full commit message under the strict rule set. Invalid messages
 * answer with a null commit and positioned problems; valid ones with a
 * parsed commit and no problems.
 */
export function parseCommitMessage(message: string): {
  commit: ParsedCommit | null;
  problems: CommitProblem[];
} {
  const normalized = message.replace(CRLF, "\n").replace(TRAILING_NEWLINES, "");
  const lines = normalized.split("\n");
  const headerLine = lines[0] ?? "";
  if (normalized.trim() === "" || headerLine.trim() === "") {
    return { commit: null, problems: problem("commit message is empty", 0, 0, 0) };
  }
  const { pieces, problems } = readHeader(headerLine);
  const secondLine = lines[1] ?? "";
  if (pieces === null) {
    return { commit: null, problems };
  }
  if (secondLine.length > 0) {
    return {
      commit: null,
      problems: problem("line after commit header must be empty", 1, 0, secondLine.length),
    };
  }

  const { footers: parsedFooters, bodyLines } = readFooters(lines.slice(1));

  // The blank separator between the header and the body is not part of the body.
  const body = bodyLines.join("\n").replace(LEADING_NEWLINES, "");
  const breakingFooter = parsedFooters.some(
    (footer) => footer.token === "BREAKING CHANGE" || footer.token === "BREAKING-CHANGE",
  );

  return {
    commit: {
      type: pieces.type,
      scope: pieces.scope,
      breaking: pieces.breaking || breakingFooter,
      description: pieces.description,
      body: body === "" ? null : body,
      footers: parsedFooters,
    },
    problems: [],
  };
}

/** Human-readable description of why a commit message is invalid, or null when valid. */
export function commitMessageProblem(message: string): string | null {
  const { problems } = parseCommitMessage(message);
  return problems[0]?.message ?? null;
}

/** Renders problems as human-readable `line:col message` lines. */
export function formatProblems(problems: CommitProblem[]): string {
  return problems.map((item) => `${item.line + 1}:${item.colStart + 1} ${item.message}`).join("\n");
}
