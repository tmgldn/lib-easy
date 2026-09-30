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

## Done — the sibling `-time` packages are integrated

The functionality of `../msg-time`, `../lint-time` and `../pub-time` now lives in lib-easy,
implemented with Node built-ins only. Their READMEs already say so; they are superseded.

- From msg-time: position-aware `LintError` rule set (valid types, noun scopes, single space
  after the colon, empty line after the header, `!` marker), used by the commit-msg hook
- From lint-time: `lib-easy precommit` — staged-file pipelines driven by a package.json
  `"precommit"` array of `[glob, ...commands]` entries; globstar/wildcard/brace-set globs,
  pipeline merging, argv chunking, shell escaping, `git add` re-staging; wired as a
  pre-commit hook
- From pub-time: semver inference (registry version plus commits since the last `v#.#.#`
  tag, `feat` → minor, `!`/`BREAKING CHANGE` → major, 0.x and prerelease special cases)
- From pub-time: release flow in `lib-easy publish` — preconditions (main, clean tree, level
  with remote), package.json sanity checks, `npm audit`, interactive confirmation with a
  final checklist, version bump, CHANGELOG section, clean reinstall, build, check-build,
  license banner injection, tag, push, `npm publish`, prefilled GitHub release link;
  `--dry-run` plans without touching anything
- From pub-time: npm package-name validation (naming rules, scopes, core-module and
  blacklist checks) in `init`
- Filled in lib-easy's own package metadata (licence, homepage, author, keywords, README.md,
  LICENSE) so the publish flow's sanity checks pass on this repo

## Next

- Publish lib-easy to npm with its own release flow, then mark the `-time` packages as
  deprecated on the registry
