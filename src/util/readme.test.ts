import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { escapeMarkdownAlt } from "./readme.ts";

test("escapeMarkdownAlt escapes brackets and backslashes", () => {
  deepStrictEqual(escapeMarkdownAlt("a]b[c\\d"), "a\\]b\\[c\\\\d");
});
