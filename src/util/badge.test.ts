import { doesNotMatch, match } from "node:assert/strict";
import { test } from "node:test";
import { getBadgeSvg } from "./badge.ts";

test("badge svg escapes xml in label and value", () => {
  match(getBadgeSvg("a<b", 'c&d"e'), /<title>a&lt;b: c&amp;d&quot;e<\/title>/);
  match(getBadgeSvg("size", "it's"), /<title>size: it&apos;s<\/title>/);
});

test("badge svg rounds coordinates to at most 2 decimal places", () => {
  const svg = getBadgeSvg("ab", "c");
  match(svg, /textLength="13.2"/);
  doesNotMatch(svg, /\d\.\d{3,}/);
});

test("badge svg has no label-specific colour policy", () => {
  doesNotMatch(getBadgeSvg("coverage", "65%"), /#d56930/);
  doesNotMatch(getBadgeSvg("npm", "v0.1.0"), /#d56930/);
  match(getBadgeSvg("npm", "v0.1.0", { value: { bg: "#0f81c1" } }), /fill="#0f81c1"/);
});

test("an empty label renders a value-only pill with a clean title", () => {
  const svg = getBadgeSvg("", "CC BY-NC-SA 4.0");
  match(svg, /<title>CC BY-NC-SA 4\.0<\/title>/);
  doesNotMatch(svg, /<title>: /);
});
