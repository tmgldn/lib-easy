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
- Fixed the pack-install-run test to read the tarball version from package.json (caught by
  the release flow itself) and added the `--no-publish` flag
- Simulated-deploy tests: the full release flow (bump, changelog, commit, tag, publish order,
  declined confirmation, `--no-publish`, failed publish) runs against real git fixtures with
  the npm steps injected through the `ReleaseDeps` seam
- Relicensed from Apache-2.0 to AGPL-3.0-or-later (LICENSE, package.json, README); the
  published 0.1.0 remains Apache-2.0, AGPL applies from the next release

## Done — the mock package sandbox

Hermetic release-flow testing: the deploy tests no longer shell out to real git or fake npm ad hoc.

- `GitRunner` seam (`lib/git/runner.ts`): everything in the release path talks to git through an
  injectable runner; `collectCommitsSinceTag`, `getCommitsSinceLastTag` and the release flow take
  it as a parameter defaulting to real git
- `MockGit` (`lib/release/sandbox.ts`): an in-memory repository speaking exactly the git surface
  lib-easy parses (porcelain v2 branch headers, `%H`/`%B` log formats, tag ranges, describe),
  scriptable for dirty trees, ahead/behind counts, missing upstreams, detached heads, failed
  fetches, failed pushes and tag collisions, recording every invocation
- `MockNpm`: a fake registry behind the existing `ReleaseDeps` seam, backed by a local version
  store — registry lookups answer from the store, `npm publish` records the tarball and bumps
  the store, `npm audit` and `check-build` are scriptable clean or failing
- Release-flow tests run on the sandbox as the default: the ad-hoc npm recorder and the
  real-git fixture setup are retired; new scripted tests cover missing upstream, ahead of the
  remote, failed fetch, failed push and tag collision, plus a full 0.1.0 → 0.2.0 two-release
  sequence asserting the store, tags and changelog across releases

## Done — AGENTS.md reconciled with reality

- Dropped "for now, all the above checks are stubs"; documented the pre-commit hook and the
  `"precommit"` package.json key; added `dev`, `build`, `publish` and `precommit` to the
  commands list
- Decision made: keep msg-time's strict commit lint (fixed type whitelist, noun scopes); AGENTS.md
  now documents the rule set instead of the loose format description
- Shipping is deferred by choice; nothing else blocks it

## Next — the api-only, mock-processed e2e

Rewrite the e2e suite so it exercises **only the lib API** (never `lib/cli/**`), runs **no real git
and no real npm**, and reaches **≥ 95% branch coverage** over `lib/**` excluding `lib/cli/**`,
measured reliably because every git/npm child_process call is processed **inside the test process
by the sandbox mocks**. One single `test()` case remains the whole e2e suite.

### Why the current approach cannot hit the target

- `lib/e2e/lifecycle.test.ts` drives real git (commits, tags, pushes, a bare remote) and real
  `npm run`/hooks, so large parts of lib execute in child processes the coverage collector never
  sees; measured branch coverage (~70%) understates real exercise and cannot be gated.
- The flow is doubled at the `ReleaseDeps` boundary (`resolvePublishedVersion`, `audit`, `npm`),
  so the real registry/audit code paths stay uncovered by construction.
- The test imports cli command functions, pulling cli code into the process and the report.

### Decisions

- **D1 — spawn seam.** `lib/util/spawn.ts` gains an injectable process executor; the default is
  the real `node:child_process`. The e2e installs an executor that routes `git` → `MockGit` and
  `npm` → `MockNpm` (argv-level), and passes everything else (`tsc`, `biome`, `node`) through to
  the real child_process. Every routed invocation is recorded for exact-argv assertions; unknown
  git/npm argv forms fail loudly so the mock cannot silently drift from what lib emits.
- **D2 — no doubling.** `runRelease` runs unmodified with **no injected git/npm deps**: the real
  `resolvePublishedVersion` (`npm show`), `npmAudit` (`npm audit`), the default `npm` runner
  (`install`/`run`/`publish`) and `realGit` all flow through the seam into the mocks. `ask` stays
  injectable (`deps.ask`) for the declined-confirmation case.
- **D3 — one test, staged.** Exactly one `test()` case in `lib/e2e/lifecycle.test.ts`, composed
  of stage functions (`stageInit`, `stageCommitLint`, `stagePrecommit`, `stageCheck`,
  `stageBuild`, `stageChangelog`, `stageDoctor`, `stageUpgrade`, `stageReleaseMatrix`,
  `stageBootstrap`). The consumer fixture stays a real on-disk project (real tsc/biome/
  `node --test` run against it — those binaries are allowed; git and npm are not).
- **D4 — coverage gate.** `check-build` becomes the gate: run the suite with
  `--experimental-test-coverage`, compute branch coverage over `lib/**/*.ts` excluding
  `lib/cli/**` and `lib/e2e/**`, fail below 95% and print the per-file offenders. Pure Node
  built-ins (a custom `--test-reporter` receiving the coverage events is preferred over parsing
  the spec text; fall back to parsing only if the reporter route proves brittle).
- **D5 — exclusions are budgeted, not hidden.** Keep a short, justified exclusion list (below);
  the gate reports the measured set and the excluded set separately.

### Existing assets to reuse

- `lib/release/sandbox.ts` — `MockGit` (in-memory repo, scriptable, records calls) and `MockNpm`
  (registry store). Extend, do not reinvent. Its `MockNpm.deps()` ReleaseDeps adapter is retired
  once D2 lands (delete it and its dead paths rather than leaving it unused).
- `lib/fixture/fixture.ts` — disposable fixture directories (keep; the suite still needs a real
  on-disk consumer for tsc/biome/node children and `linkSelfInto` config resolution).
- The failure-condition matrix already proven in the current lifecycle test — port every case
  into the staged rewrite (commit-lint rule matrix, precommit config/command failures, check
  violations, doctor findings, publish preconditions, the per-field sanity matrix, dry-run,
  declined confirmation, `--no-publish`, two release cycles).

### Work breakdown

**Phase 1 — spawn seam.** In `lib/util/spawn.ts`: add a `ProcessExecutor` interface
(`captureSync`, `run`, `runShell`), a module-level default of `undefined` (= real child_process),
and `useProcessExecutor(executor | null)`. `capture`, `runAttached` and `runShellAttached` consult
it. Production behavior is byte-identical when no executor is installed. Shell-string pipelines
(precommit commands) stay real; the test must not put git/npm inside pipeline commands.

**Phase 2 — extend the mocks.**

`MockGit` additions (the exact argv forms lib emits today):

- `config core.hooksPath <dir>` (set) and `config core.hooksPath` (get) — for
  `lib/git/hooks.ts` `installHooks`/`readHooksPath`
- `diff --diff-filter=ACM --name-only --cached` — for `lib/precommit/precommit.ts`; backed by a
  scriptable staged-files list the test drives (add records staging)
- already supported: `--no-optional-locks status --porcelain=2 --branch`, `remote`,
  `fetch --all --prune`, `describe --tags --abbrev=0`, `tag --list v*`, `tag -a <t> -m <v>`,
  `add`, `commit -m`, `push`, `push origin <tag>`, `%B` and `%H/%B` log formats with tag ranges
- unknown forms throw (the mock must never guess)

`MockNpm` becomes an argv processor (same recording discipline):

- `show <name> version` → the registry store; unknown package answers like npm (non-zero), so
  the real `resolvePublishedVersion` executes its not-found path
- `audit` → scriptable clean/vulnerable (covers the real `npmAudit`)
- `install [--engine-strict]` → success; recreate the `node_modules/lib-easy` symlink
  (`linkSelfInto`) so consumer `extends lib-easy/...` config resolution survives the release
  flow's `rm node_modules`
- `run build` → dispatch to `buildProject(root)` in-process (keeps the release build real at the
  lib level and coverage-visible)
- `run check-build` → scriptable clean/failing; one scripted run may execute the real
  `node --test "lib/**/*.test.ts"` child for authenticity
- `publish` → scriptable failure, or record `{name, version}` into the store (so the *second*
  release's `npm show` really answers `0.1.0`)

**Phase 3 — release-flow hardening (small production changes).**

- `runRelease` registers `process.on("SIGINT"/"SIGQUIT"/"SIGTERM", ...)` per call; with a dozen
  scripted calls in one process this trips the max-listeners warning. Keep the handler references
  and remove them when the steps finish (try/finally), or register once idempotently.
- `ask` (`lib/util/ask.ts`): optionally accept an injectable readline stream defaulting to
  `process.stdin`, so the suite can drive a real `y`/`n` answer; otherwise exclude `ask.ts` (a
  handful of branches) in the budget.

**Phase 4 — rewrite `lib/e2e/lifecycle.test.ts`.** One `test()` case, zero imports from
`lib/cli/**`, `useProcessExecutor(router)` installed before any stage. Stage list:

1. `stageInit` — `validateNpmName` matrix (capitals, spaces, special chars, leading period,
   underscore, blacklisted, core module, scoped forms, 214+ chars); `initProject` output; rerun
   idempotence
2. `stageHooks` — `installHooks` writes the launchers and configures `core.hooksPath` through the
   mock; `readHooksPath` reads it back; launcher content sanity
3. `stageCommitLint` — every `lintCommitMessage` rule (empty, non-conventional, bad type, bad
   scope, missing description, spacing, non-empty second line, `!` marker) plus
   `formatLintErrors`; pure, no processes
4. `stagePrecommit` — no config, malformed config (non-array, entry without command, non-string
   entries), nothing staged, matching and non-matching globs, a failing pipeline command,
   the marker pipeline against scripted staged files
5. `stageCheck` — `checkLayout` + `allChecks` on the fixture: stray root test file, `.scripts/`
   folder, a failing consumer test (each fails the aggregate), then clean and green; `tsc`,
   `biome` and `node --test` run for real here
6. `stageBuild` — `buildProject`: ESM output, `.d.ts`, generated bin, shebang
7. `stageChangelog` — seed `MockGit` commits (feat, scoped fix, breaking with footer, merge
   junk) and tags; `collectCommitsSinceTag`, `renderChangelog` (all sections),
   `composeChangelog` (fresh file, insert-after-title, replace-existing-Unreleased),
   `writeChangelogSection`
8. `stageDoctor` — `diagnose` findings matrix: broken/missing `biome.json` and `tsconfig.json`
   extends, the `exit 1` tripwire, unset and wrong `core.hooksPath`, pending migrations, then a
   clean report
9. `stageUpgrade` — `installedLibEasyVersion` (missing package.json, missing dep, present),
   `pendingCodemods` boundaries, `runPendingCodemods`, `updateDependencyRange`, compare helpers
10. `stageReleaseMatrix` — `runRelease` unmodified against scripted states:
    preconditions (not a repo, non-main branch, dirty tree, remote without upstream, ahead,
    behind, failed fetch), the per-field sanity matrix, audit failure, no new commits, declined
    confirmation, `--dry-run` (nothing written), `--no-publish`, failed `run check-build`,
    failed publish, tag collision, failed push; then the happy paths: first release 0.1.0
    (never published), second release from the store (fix → patch, feat → minor, `!`/breaking →
    major, prerelease `1.0.0-x` → finalize to 1.0.0), author as object (banner string form),
    github and non-github homepage link branches
11. `stageBootstrap` — `lib/bootstrap.ts` happy path and its not-lib-easy guard (mock git for
    hooks, real build)

**Phase 5 — the gate.** `lib/e2e/gate.ts` (non-test file, excluded from the measured set):
runs the suite with coverage, aggregates branch coverage over the measured set, prints
offenders, exits non-zero below 95%. Wire `package.json` `"check-build"` to it. Keep the
justified exclusion list in the gate output and this plan:

- `isOnline` (real DNS; environment-dependent) — the `npm show` happy and not-found paths are
  covered via the mock; the DNS fallback branch is not
- `capture`/`runAttached` spawn-error branches (`result.error`, child `error` events)
- `dependencyBin`'s missing-binary throw
- `ask` (unless the Phase 3 stream refactor lands)
- `lib/cli/**` entirely (by definition of this measure)

**Phase 6 — verify and record.** `npm test` green; `npx lib-easy check` green (which now includes
the gate via check-build); record the final measured branch % and per-file table in this file;
confirm the suite runs in well under a minute and the executor throws if any stage tries to spawn
real git/npm.

### Acceptance criteria

- Exactly one `test()` case under `lib/e2e/`; the file imports nothing from `lib/cli/**`
- No real git, no real npm anywhere in the suite: every git/npm child_process call is processed
  by `MockGit`/`MockNpm` inside the test process, with exact-argv recordings asserted
- Branch coverage ≥ 95% over `lib/**/*.ts` minus `lib/cli/**`, minus `lib/e2e/**`, minus the
  budgeted exclusions — enforced by `check-build`, with offenders listed
- The release flow runs unmodified (no `ReleaseDeps` doubling except `ask`); the second release
  reads its previous version from the mock registry store
- `npm test`, `npx lib-easy check` and `npm run check-build` all green

### Risks

- Mock drift: lib changing a git/npm invocation breaks the mock silently — mitigated by
  fail-loud unknown forms and exact-argv assertions on recorded calls
- Coverage report format stability across node versions — prefer the reporter event API over
  scraping; pin the parsing to the fields the gate needs
- Listener accumulation across many scripted `runRelease` calls — addressed in Phase 3
- The single-test concentration of failure remains: stage functions with precise assert
  messages are the mitigation; a failure must name its stage
- The fixture's `node_modules/lib-easy` symlink must survive the release flow's
  `rm node_modules` — the mock `install` relinks it (Phase 2)

Ship (the AGPL release through the publish flow) stays queued behind this work.

### Ship

- Release the AGPL build through the publish flow once the e2e rewrite is done
- Mark the `-time` packages deprecated on the registry, pointing at lib-easy
