/**
 * Conventional commits 1.0.0 parser, pure string work.
 *
 * Grammar (https://www.conventionalcommits.org/en/v1.0.0/):
 *   <type>[optional scope][!]: <description>
 *   [optional body]
 *   [optional footer(s)]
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

export class CommitParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommitParseError";
  }
}

const LOOSE_HEADER_PATTERN = /^([a-zA-Z0-9]+)(?:\(([^()]*)\))?(!?):(.*)$/;

/** Footer token: dashes instead of spaces, or the special BREAKING CHANGE forms. */
const FOOTER_START_PATTERN = /^(BREAKING CHANGE|BREAKING-CHANGE|[a-zA-Z0-9-]+)(: | #)(.*)$/;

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

function parseHeader(header: string): {
  type: string;
  scope: string | null;
  breaking: boolean;
  description: string;
} {
  const loose = LOOSE_HEADER_PATTERN.exec(header);
  if (loose === null) {
    throw new CommitParseError(`first line is not "<type>[scope][!]: <description>": "${header}"`);
  }
  const type = loose[1] ?? "";
  const rawScope = loose[2];
  const breaking = loose[3] === "!";
  const afterColon = loose[4] ?? "";

  let scope: string | null = null;
  if (rawScope !== undefined) {
    if (rawScope.trim() === "") {
      throw new CommitParseError("scope in parentheses must not be empty");
    }
    scope = rawScope;
  }
  if (afterColon === "") {
    throw new CommitParseError("description must not be empty");
  }
  if (!afterColon.startsWith(" ")) {
    throw new CommitParseError('a single space must follow the colon, like "feat: message"');
  }
  const description = afterColon.slice(1);
  if (description.trim() === "") {
    throw new CommitParseError("description must not be empty");
  }
  return { type, scope, breaking, description };
}

/** Parses a commit message; throws CommitParseError with a specific reason when invalid. */
export function parseCommitMessage(message: string): ParsedCommit {
  const normalized = message.replace(/\r\n/g, "\n").replace(/\n+$/, "");
  if (normalized.trim() === "") {
    throw new CommitParseError("commit message is empty");
  }
  const lines = normalized.split("\n");
  const header = lines[0] ?? "";
  if (header.trim() === "") {
    throw new CommitParseError("commit message has an empty first line");
  }
  const { type, scope, breaking: breakingBang, description } = parseHeader(header);

  const rest = lines.slice(1);

  // The last paragraph is the footer block when its first line looks like a footer.
  let lastParagraphStart = rest.length;
  for (let index = rest.length - 1; index >= 0 && (rest[index] ?? "").trim() !== ""; index -= 1) {
    lastParagraphStart = index;
  }

  const footerLines = rest.slice(lastParagraphStart);
  const startsWithFooter =
    footerLines.length > 0 && matchesFooterStart(footerLines[0] ?? "") !== null;

  const parsedFooters: CommitFooter[] = [];
  let bodyLines: string[];
  if (startsWithFooter) {
    let current = matchesFooterStart(footerLines[0] ?? "");
    for (const line of footerLines.slice(1)) {
      const started = matchesFooterStart(line);
      if (started !== null) {
        if (current !== null) {
          parsedFooters.push(current);
        }
        current = started;
      } else if (current !== null) {
        current = { token: current.token, value: `${current.value}\n${line}` };
      }
    }
    if (current !== null) {
      parsedFooters.push(current);
    }
    bodyLines = rest.slice(0, lastParagraphStart);
    while (bodyLines.length > 0 && (bodyLines.at(-1) ?? "").trim() === "") {
      bodyLines.pop();
    }
  } else {
    bodyLines = rest;
  }

  // The blank separator between the header and the body is not part of the body.
  const body = bodyLines.join("\n").replace(/^\n+/, "");
  const breakingFooter = parsedFooters.some(
    (footer) => footer.token === "BREAKING CHANGE" || footer.token === "BREAKING-CHANGE",
  );

  return {
    type,
    scope,
    breaking: breakingBang || breakingFooter,
    description,
    body: body === "" ? null : body,
    footers: parsedFooters,
  };
}

/** Human-readable description of why a commit message is invalid, or null when valid. */
export function commitMessageProblem(message: string): string | null {
  try {
    parseCommitMessage(message);
    return null;
  } catch (error) {
    if (error instanceof CommitParseError) {
      return error.message;
    }
    return "commit message could not be parsed";
  }
}
