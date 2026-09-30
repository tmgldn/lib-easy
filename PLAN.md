# lib-easy Plan

## Done

- Bootstrapped the repo: full `package.json` (dev/build/check-build tripwire/test, bin, engines),
  canonical `tsconfig.json` and `biome.json` doubling as the consumer-extended bases, minimal
  `cli/index.ts` and `lib/` skeleton, stubbed `npx lib-easy check`
- Test harness + temp-fixture helper, plus the first pure module: the conventional-commit parser
  with thorough unit tests
- Layout enforcement in `check`: `cli/*.ts` contain only `export from` (TS compiler API), tests
  match `lib/**/*.test.ts` only, no `.scripts` folders
- `init`: generates consumer `package.json`, `tsconfig.json`/`biome.json` extending lib-easy's,
  with the golden invariant test (init output always passes `check`)
- Git hooks via `core.hooksPath`: commit-msg uses the parser, pre-push runs the check subset,
  all Node built-ins
- `build`: ESM + `.d.ts` output only, generated bin files, verified by a pack → install → run test
- `changelog`: conventional commits since the last tag → `CHANGELOG.md`, pure string work
- `doctor`: verifies extended configs, real `check-build`, installed hooks, pending migrations
- `upgrade` codemod registry keyed on installed version; publish flow runs full `check` first
- Dogfood hardening: lib-easy runs its own hooks/check/publish loop, real project-specific
  `check-build`
- Adopted `@types/node` and dropped the hand-written ambient declarations

## Next — integrate the sibling `-time` packages

The functionality of `../msg-time`, `../lint-time` and `../pub-time` is being folded into
lib-easy. Their READMEs already say so; after the items below ship, they are superseded. All of
this is achievable with Node built-ins — no new dependencies.

### From msg-time — position-aware commit message linting

- Return structured `LintError` items (message, line, colStart, colEnd) from the commit-message
  check, so hook output points at the exact problem
- Enforce msg-time's full rule set: valid types (build chore ci docs feat fix perf refactor
  revert style test), scope must be a noun, exactly one space after the colon, empty line after
  the header, `!` breaking-change marker
- Reuse msg-time's test cases where applicable

### From lint-time — staged-file linting (pre-commit)

- `lib-easy precommit` (hidden hook command): run configured commands against staged files,
  lint-staged-style, from a package.json array of `[glob, ...commands]` entries
- Port lint-time's glob-to-regex (`**` globstar, `*` wildcard, `{a,b}` brace sets) and shell
  escaping
- Port pipeline merging (dedupe command sequences across matching files) and argv chunking below
  a max length
- Re-stage fixed files with `git add` after each pipeline
- Generate and install a pre-commit hook alongside the existing commit-msg and pre-push hooks

### From pub-time — release flow

- Semver inference: next version from the npm registry version plus commits since the last
  `v#.#.#` tag; `feat` → minor, `!`/`BREAKING CHANGE` → major, patch otherwise, including the
  0.x special cases
- Publish preconditions: on `main` with `origin/main` upstream, level with remote, clean tree
- `package.json` sanity checks before publishing: name, `files`, license, keywords,
  description, engines, homepage, and a real `README.md`
- `npm audit` clean as a publish precondition
- Clean reinstall (`npm install --engine-strict --ignore-scripts`), then build, test and
  check-build before publishing
- Tag `v#.#.#`, push commits and tag, `npm publish`, then print a prefilled GitHub release link
  with the generated changelog body
- Interactive `release? [N/y]` confirmation with a final human checklist, skipped under
  `--dry-run`
- Interactive npm package-name validation in `init` (pub-time's `.scripts/lib/npmName.ts` rules)
- Optional: inject a `/**! name | author | @license */` banner into built entrypoints at
  publish time
