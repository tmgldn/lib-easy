import { doesNotMatch, match } from "node:assert/strict";
import { test } from "node:test";
import { getSmartBadgeSvg } from "./badge.ts";

test("badge svg escapes xml in label and value", () => {
  match(getSmartBadgeSvg("a<b", 'c&d"e'), /<title>a&lt;b: c&amp;d&quot;e<\/title>/);
  match(getSmartBadgeSvg("size", "it's"), /<title>size: it&apos;s<\/title>/);
});

test("badge svg rounds coordinates to at most 2 decimal places", () => {
  const svg = getSmartBadgeSvg("ab", "c");
  match(svg, /textLength="13.2"/);
  doesNotMatch(svg, /\d\.\d{3,}/);
});

test("pre-release detection is stateless across calls", () => {
  // a regex with the g flag alternates lastIndex between test() calls,
  // which would flip the colour on every second call
  for (let call = 0; call < 3; call += 1) {
    match(getSmartBadgeSvg("npm", "v0.1.0"), /#d56930/);
    match(getSmartBadgeSvg("npm", "v1.0.0"), /#0f81c1/);
  }
});

test("coverage badge colour bands", () => {
  const bands: Array<[string, string]> = [
    ["65%", "#d56930"],
    ["72%", "#ada134"],
    ["78%", "#85ad34"],
    ["85%", "#5d9a0a"],
    ["95%", "#3faa01"],
  ];
  for (const [value, colour] of bands) {
    match(getSmartBadgeSvg("coverage", value), new RegExp(`fill="${colour}"`));
  }
});

test("an empty label renders a value-only pill with a clean title", () => {
  const svg = getSmartBadgeSvg("", "CC BY-NC-SA 4.0");
  match(svg, /<title>CC BY-NC-SA 4\.0<\/title>/);
  doesNotMatch(svg, /<title>: /);
});
