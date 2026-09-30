import { deepStrictEqual, equal, match, strictEqual, throws } from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CommitParseError,
  commitMessageProblem,
  isConventionalCommit,
  parseCommitMessage,
} from "./parser.ts";

describe("valid commit messages", () => {
  test("minimal feat", () => {
    const parsed = parseCommitMessage("feat: add login");
    deepStrictEqual(parsed, {
      type: "feat",
      scope: null,
      breaking: false,
      description: "add login",
      body: null,
      footers: [],
    });
  });

  test("fix with scope", () => {
    const parsed = parseCommitMessage("fix(api): handle 404");
    strictEqual(parsed.type, "fix");
    strictEqual(parsed.scope, "api");
    strictEqual(parsed.description, "handle 404");
    strictEqual(parsed.breaking, false);
  });

  test("breaking change with bang", () => {
    const parsed = parseCommitMessage("feat!: drop node 18 support");
    strictEqual(parsed.breaking, true);
  });

  test("breaking change with scope and bang", () => {
    const parsed = parseCommitMessage("refactor(core)!: extract scheduler");
    strictEqual(parsed.type, "refactor");
    strictEqual(parsed.scope, "core");
    strictEqual(parsed.breaking, true);
  });

  test("type with digits and custom types are allowed", () => {
    strictEqual(parseCommitMessage("deps2: bump").type, "deps2");
    strictEqual(parseCommitMessage("chore: cleanup").type, "chore");
  });

  test("body after blank line", () => {
    const parsed = parseCommitMessage("feat: add flag\n\nLonger explanation\nspanning lines.");
    strictEqual(parsed.body, "Longer explanation\nspanning lines.");
  });

  test("multi-paragraph body is preserved verbatim", () => {
    const parsed = parseCommitMessage("fix: a\n\nPara one.\n\nPara two.\n");
    strictEqual(parsed.body, "Para one.\n\nPara two.");
  });

  test("trailing newlines from git are stripped", () => {
    const parsed = parseCommitMessage("feat: x\n");
    strictEqual(parsed.description, "x");
    strictEqual(parsed.body, null);
  });

  test("CRLF line endings are handled", () => {
    const parsed = parseCommitMessage("feat: x\r\n\r\nBody line.\r\n");
    strictEqual(parsed.body, "Body line.");
  });

  test("footer with colon", () => {
    const parsed = parseCommitMessage("feat: x\n\nReviewed-by: Z\nRefs: #133");
    deepStrictEqual(parsed.footers, [
      { token: "Reviewed-by", value: "Z" },
      { token: "Refs", value: "#133" },
    ]);
    strictEqual(parsed.body, null);
  });

  test("footer with hash separator", () => {
    const parsed = parseCommitMessage("fix: crash\n\nCloses #123");
    deepStrictEqual(parsed.footers, [{ token: "Closes", value: "#123" }]);
  });

  test("BREAKING CHANGE footer marks breaking", () => {
    const parsed = parseCommitMessage("feat: x\n\nBREAKING CHANGE: config format changed");
    strictEqual(parsed.breaking, true);
    deepStrictEqual(parsed.footers, [{ token: "BREAKING CHANGE", value: "config format changed" }]);
  });

  test("BREAKING-CHANGE footer also marks breaking", () => {
    const parsed = parseCommitMessage("feat: x\n\nBREAKING-CHANGE: y");
    strictEqual(parsed.breaking, true);
  });

  test("footer value may span multiple lines", () => {
    const parsed = parseCommitMessage("feat: x\n\nBREAKING CHANGE: first line\nsecond line");
    strictEqual(parsed.footers[0]?.value, "first line\nsecond line");
  });

  test("body and footer together", () => {
    const parsed = parseCommitMessage("feat: x\n\nBody text.\n\nReviewed-by: Z");
    strictEqual(parsed.body, "Body text.");
    deepStrictEqual(parsed.footers, [{ token: "Reviewed-by", value: "Z" }]);
  });

  test("footer-like line mid-paragraph stays body", () => {
    const parsed = parseCommitMessage(
      "feat: x\n\nSome intro prose\nNote: this is just prose\nmore prose\n",
    );
    strictEqual(parsed.body, "Some intro prose\nNote: this is just prose\nmore prose");
    deepStrictEqual(parsed.footers, []);
  });

  test("paragraph that starts footer-like is parsed as footers", () => {
    const parsed = parseCommitMessage("feat: x\n\nReviewed-by: Z");
    deepStrictEqual(parsed.footers, [{ token: "Reviewed-by", value: "Z" }]);
    strictEqual(parsed.body, null);
  });

  test("description keeps inner punctuation", () => {
    const parsed = parseCommitMessage('fix(parser): handle "edge: case" correctly');
    strictEqual(parsed.description, 'handle "edge: case" correctly');
  });
});

describe("invalid commit messages", () => {
  const invalid = (message: string, problem: RegExp): void => {
    throws(() => parseCommitMessage(message), CommitParseError);
    const reason = commitMessageProblem(message);
    if (reason === null) {
      throw new Error(`expected "${message}" to be invalid`);
    }
    match(reason, problem);
    strictEqual(isConventionalCommit(message), false);
  };

  test("empty message", () => {
    invalid("", /empty/);
    invalid("\n\n  \n", /empty/);
  });

  test("missing colon", () => {
    invalid("feat add login", /first line/);
  });

  test("missing description", () => {
    invalid("feat:", /description must not be empty/);
    invalid("feat: ", /description must not be empty/);
  });

  test("missing space after colon", () => {
    invalid("feat:add login", /single space must follow the colon/);
  });

  test("type with space", () => {
    invalid("feat api: add login", /first line/);
  });

  test("empty scope", () => {
    invalid("feat(): add login", /scope/);
    invalid("feat( ): add login", /scope/);
  });

  test("unclosed scope", () => {
    invalid("feat(api: add login", /first line/);
  });

  test("description only whitespace", () => {
    invalid("feat:    ", /description must not be empty/);
  });
});

describe("isConventionalCommit", () => {
  test("accepts good messages", () => {
    strictEqual(isConventionalCommit("feat: a"), true);
    strictEqual(isConventionalCommit("chore(release)!: v2.0.0"), true);
  });

  test("commitMessageProblem returns null when valid", () => {
    strictEqual(commitMessageProblem("feat: a"), null);
    equal(typeof commitMessageProblem("nope"), "string");
  });
});
