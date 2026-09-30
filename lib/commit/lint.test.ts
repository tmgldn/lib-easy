import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { formatLintErrors, type LintError, lintCommitMessage } from "./lint.ts";

const one = (message: string): LintError[] => lintCommitMessage(message);

describe("lintCommitMessage", () => {
  describe("valid messages", () => {
    test("minimal conventional message", () => {
      deepStrictEqual(one("test: description"), []);
    });

    test("message with body after blank line", () => {
      deepStrictEqual(one("test: description\n\naaa"), []);
    });

    test("breaking bang marker", () => {
      deepStrictEqual(one("test!: description\n\naaa"), []);
    });

    test("scope and bang", () => {
      deepStrictEqual(one("test(scope)!: description\n\naaa"), []);
    });

    test("noun scopes with separators and digits after the first letter", () => {
      deepStrictEqual(one("feat(api-server): description"), []);
      deepStrictEqual(one("feat(core lib): description"), []);
      deepStrictEqual(one("fix(e2e): description"), []);
      deepStrictEqual(one("chore(they're): description"), []);
    });

    test("crlf and trailing newlines are normalized", () => {
      deepStrictEqual(one("feat: x\r\n\r\nBody line.\r\n"), []);
    });
  });

  describe("invalid messages (ported from msg-time)", () => {
    test("empty message", () => {
      deepStrictEqual(one(""), [
        { message: "commit message is empty", line: 0, colStart: 0, colEnd: 0 },
      ]);
    });

    test("line without a colon", () => {
      deepStrictEqual(one("#"), [
        {
          message: "commit does not follow the Conventional Commits standard",
          line: 0,
          colStart: 0,
          colEnd: 1,
        },
      ]);
      deepStrictEqual(one("abc description"), [
        {
          message: "commit does not follow the Conventional Commits standard",
          line: 0,
          colStart: 0,
          colEnd: 15,
        },
      ]);
    });

    test("invalid type", () => {
      const invalidType = (message: string, colEnd: number): void => {
        deepStrictEqual(one(message), [
          {
            message:
              "commit should start with a valid commit type\n  valid ones:\n    build chore ci docs feat fix perf refactor revert style test",
            line: 0,
            colStart: 0,
            colEnd,
          },
        ]);
      };
      invalidType(":", 0);
      invalidType("abc:", 3);
      invalidType("abc: description", 3);
      invalidType(": description", 0);
    });

    test("missing description", () => {
      deepStrictEqual(one("test:"), [
        {
          message: "commit message needs a description after the colon",
          line: 0,
          colStart: 5,
          colEnd: 5,
        },
      ]);
    });

    test("non-empty line after the header", () => {
      deepStrictEqual(one("test: description\naaa\n"), [
        {
          message: "line after commit header must be empty",
          line: 1,
          colStart: 0,
          colEnd: 3,
        },
      ]);
    });

    test("scope is not a noun", () => {
      deepStrictEqual(one("test(-)!: description\n\naaa"), [
        {
          message: "commit message (scope) is not a valid noun",
          line: 0,
          colStart: 5,
          colEnd: 6,
        },
      ]);
    });

    test("no space after the colon", () => {
      deepStrictEqual(one("test:description"), [
        {
          message: "commit message needs a space after the colon",
          line: 0,
          colStart: 5,
          colEnd: 5,
        },
      ]);
    });

    test("multiple spaces after the colon", () => {
      deepStrictEqual(one("test:   description"), [
        {
          message: "commit message needs only 1 space after the colon",
          line: 0,
          colStart: 6,
          colEnd: 8,
        },
      ]);
    });
  });

  test("formatLintErrors renders line:col positions", () => {
    const rendered = formatLintErrors(lintCommitMessage("test:description"));
    strictEqual(rendered, "1:6 commit message needs a space after the colon");
  });
});
