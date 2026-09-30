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

## Done — shipping

- Released v0.1.0 with lib-easy's own publish flow: the flow ran check, audit, version
  inference (0.0.1 → 0.1.0), changelog, clean reinstall, build, check-build, banner injection,
  the `ci: release v0.1.0` commit and the `v0.1.0` tag (`--no-publish`, since npm auth is
  manual); `npm publish` was run by hand from the repo
- Fixed the pack-install-run test to read the tarball version from package.json (caught by the
  release flow itself) and added the `--no-publish` flag
- Simulated-deploy tests: the full release flow (bump, changelog, commit, tag, publish order,
  declined confirmation, `--no-publish`, failed publish) runs against real git fixtures with
  the npm steps injected through the `ReleaseDeps` seam
- Relicensed from Apache-2.0 to AGPL-3.0-or-later (LICENSE, package.json, README); the
  published 0.1.0 remains Apache-2.0, AGPL applies from the next release

## Next

### Mock package sandbox for hermetic testing (planned, not built)

The deploy tests still shell out to real git and fake npm ad hoc. A sandbox makes the release
flow testable offline, deterministically and across multi-release sequences:

- Mock git repo: an in-memory implementation of just the git surface lib-easy talks to
  (`status --porcelain=2 --branch`, `tag`, `log`, `remote`, `fetch`, `add`, `commit`, `push`),
  scriptable to force scenarios that are awkward to stage for real: dirty trees, ahead/behind
  counts, missing upstream, detached heads, failed pushes, tag collisions
- Mock npm publish: a fake npm behind the existing `ReleaseDeps` seam, backed by a local
  version store — `npm show <name> version` answers from the store, `npm publish` records the
  tarball and bumps the store, `npm audit` is scriptable clean or vulnerable, so
  "already published" states and 0.1.0 → 0.2.0 sequences become assertable
- Wire both into the release-flow tests as the default, retiring the ad-hoc npm recorder and
  the real-git fixture setup wherever the sandbox suffices

### Reconcile AGENTS.md with reality

- Drop "for now, all of the above checks are stubs" (none are)
- Document the pre-commit hook and the `"precommit"` package.json key alongside the
  commit/push hooks, and add `publish`/`build`/`dev` to the commands list
- Decide: keep msg-time's strict commit lint (fixed type whitelist, noun scopes) or relax to
  the pure conventional-commits format AGENTS.md describes

### Ship

- Release the AGPL build through the publish flow once the sandbox and AGENTS.md items are done
- Mark the `-time` packages deprecated on the registry, pointing at lib-easy
