import { deepStrictEqual, match } from "node:assert/strict";
import { test } from "node:test";
import { renderHookScript } from "./sanityChecks.ts";

test("hook script is the plain opinionated lib-easy invocation", () => {
  const script = renderHookScript("pre-push");
  match(script, /^#!\/bin\/sh\n/);
  match(script, /npm exec --quiet --offline -- lib-easy git-hook pre-push "\$@"/);
  // no self-guard wrapper and no backup chaining
  deepStrictEqual(script.includes("devDependencies"), false);
  deepStrictEqual(script.includes("lib-easy-orig"), false);
});

test("hook script uses the verbatim hook name for each hook", () => {
  deepStrictEqual(
    renderHookScript("pre-commit"),
    '#!/bin/sh\nnpm exec --quiet --offline -- lib-easy git-hook pre-commit "$@"',
  );
  deepStrictEqual(
    renderHookScript("commit-msg"),
    '#!/bin/sh\nnpm exec --quiet --offline -- lib-easy git-hook commit-msg "$@"',
  );
});
