import { deepStrictEqual } from "node:assert/strict";
import { test } from "node:test";
import { escapeMarkdownAlt, formatSize } from "./readme.ts";

test("formatSize formats byte counts for the size badge", () => {
  deepStrictEqual(formatSize(987), "987B");
  deepStrictEqual(formatSize(999), "999B");
  deepStrictEqual(formatSize(1000), "1kB");
  deepStrictEqual(formatSize(1500), "1.5kB");
  deepStrictEqual(formatSize(23114), "23.1kB");
  deepStrictEqual(formatSize(1_000_000), "1MB");
  deepStrictEqual(formatSize(1_500_000), "1.5MB");
});

test("escapeMarkdownAlt escapes brackets and backslashes", () => {
  deepStrictEqual(escapeMarkdownAlt("a]b[c\\d"), "a\\]b\\[c\\\\d");
});
