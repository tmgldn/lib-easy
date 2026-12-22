import { match } from "node:assert/strict";
import { test } from "node:test";
import { renderHookScript } from "./sanityChecks.ts";

test("hook script is self-guarding and chains backed-up foreign hooks", () => {
  const script = renderHookScript("git-hook pre-push", ".git/hooks", "pre-push");
  match(script, /^#!\/bin\/sh\n/);
  match(script, /no-op outside\n# lib-easy managed repositories/);
  match(script, /devDependencies\['lib-easy'\]/);
  match(script, /npm exec --quiet --offline -- lib-easy git-hook pre-push "\$@" \|\| exit \$\?/);
  match(script, /if \[ -x "\.git\/hooks\/pre-push\.lib-easy-orig" \]; then/);
  match(script, /"\.git\/hooks\/pre-push\.lib-easy-orig" "\$@"/);
});

test("hook script embeds the resolved hooks directory", () => {
  const script = renderHookScript("git-hook commit-msg", "/abs/hooks", "commit-msg");
  match(script, /lib-easy git-hook commit-msg/);
  match(script, /"\/abs\/hooks\/commit-msg\.lib-easy-orig"/);
});
