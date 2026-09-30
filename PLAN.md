# lib-easy Build Plan

Ordered so that every milestone ends with something executable and verifiable. Ordering principle:
testing infrastructure lands first, every command starts as a stub, and each real check replaces its
stub without ever breaking the local workflow.

## M0 — Bootstrap the repo

- Full `package.json` (scripts: `dev`, `build`, `check-build: "exit 1"`, plus `test`; `bin`;
  `engines: node >= 20.1.0`)
- Canonical `tsconfig.json` and `biome.json` in the repo root — these double as the files consumers
  `extend`, so they exist from day one
- Minimal `cli/index.ts` (only `export from`) and `lib/` skeleton; `npx lib-easy check` exists and
  prints "stub says success" for every not-yet-built check
- One trivial `lib/**/*.test.ts` proving the harness

**Done when:** `node --test` passes, `npx lib-easy check` exits 0, `npx lib-easy doctor` reports
what's still stubbed.

## M1 — Test harness + first pure module

- Temp-fixture helper: `mkdtemp` under `os.tmpdir()`, template writer, teardown
- Commit-message parser (conventional commits) as the first real `lib/` module, with thorough unit
  tests

**Done when:** parser unit tests green across valid/invalid/edge cases; fixture helper reusable by
all later integration tests.

## M2 — Layout enforcement

- Real checks behind the `check` stub: `cli/*.ts` contain only `export from` (TS compiler API), test
  files match `lib/**/*.test.ts`, no `.scripts` folders

**Done when:** integration test — generated clean fixture passes `check`; three dirty fixtures (bad
cli file, stray test, `.scripts/`) each fail with a specific message. `check` also passes on
lib-easy itself.

## M3 — `init`

- Generates consumer `package.json`, `tsconfig.json`/`biome.json` extending lib-easy's, writes
  scripts, `lib/` and `cli/` skeletons

**Done when:** the golden invariant test passes: whatever `init` produces, `check` accepts. Re-run
after every later milestone.

## M4 — Git hooks

- `init` sets `core.hooksPath` to generated hook files; commit-msg hook uses the M1 parser;
  pre-push runs the check subset; all Node built-ins

**Done when:** in a `git init`-ed temp fixture, a commit with a bad message is rejected, a good one
passes, and the pre-push hook runs `check`.

## M5 — `build`

- ESM + `.d.ts` output, no CJS, no bundling; CLI bin files (`#!/usr/bin/env node`) generated from
  `cli/*.ts`

**Done when:** built output can be `npm pack`-ed, installed into a fixture, and the generated binary
runs. Missing `cli/` folder produces no bin and no error.

## M6 — `changelog`

- Conventional commits since last tag → `CHANGELOG.md`, pure string work

**Done when:** temp git repo with known commits and a tag produces exact expected output.

## M7 — `doctor`

- Verifies configs actually extend lib-easy's, `check-build` isn't the tripwire, hooks installed and
  pointing at generated files; reports pending migrations

**Done when:** fixture with the `exit 1` tripwire fails doctor; fixing `check-build` makes it pass;
both cases asserted in tests.

## M8 — `upgrade` + publish flow

- Codemod registry keyed on installed version (stubs acceptable); publish flow runs full `check`
  before publishing

**Done when:** doctor on a fixture with an older fake version reports the pending migration; publish
dry-run in a fixture refuses to proceed when `check` fails.

## M9 — Dogfood hardening

- lib-easy's own hooks, check, and publish flow run against itself; replace its own `check-build`
  tripwire with a real project-specific check (pack → install → run, per M5)

**Done when:** the full loop — commit, push, pack, install, run — works on this repo with no special
carve-outs.

## Standing dependencies

Two checks keep the milestones honest:

- The M3 invariant test (init output must always pass check) is rerun in every milestone.
- M5's pack test is the only place packaging is verified — nothing in-tree counts.
