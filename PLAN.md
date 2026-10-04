# PLAN.md — `lib-easy sync`

A single command that converges a project onto the current lib-easy contract,
replacing the removed `init`, `doctor`, `upgrade` and `check`.

## Context

`init`, `doctor`, `upgrade`, the migration machinery, and the `check` command
were removed from lib-easy. The old functionality remains available in git
history and can be consulted there if needed. **1-to-1 equivalence with the
old commands is not a goal** — where an exact match would make the design
messier, the simpler behaviour wins.

The check *library* (`lib/check/`: registry, layout, run) survives the removal
of the `check` command, because pre-publish and the pre-push hook call
`runChecks` directly. It is not dead code; it becomes sync's verification
engine.

## Core idea: converge, don't migrate

The old design kept a migration ledger: `init` seeded a version chain,
`upgrade` replayed the delta, `doctor` reported the delta as pending. That is
three commands maintaining one model, and the ledger is the highest-maintenance
part of it.

The replacement invariant is cheaper: **the running lib-easy can compute the
desired end state on its own.** A project either matches that state or it
doesn't. So `sync` is:

```
read contract → diff against project → apply safe fixes → run the checks → report
```

Idempotent by construction: a second run is a no-op. No versions, no
`canApply`, no `migrationsUpTo`, no templates directory.

## Ownership model

What sync may write depends on the tier of each contract entry:

| Tier | Examples | Sync behaviour |
| --- | --- | --- |
| lib-easy-owned | git hooks, `core.hooksPath` | overwrite silently |
| seeded, user-owned | `package.json` scripts, `allowScripts`, `engines` | create if missing, never overwrite |
| advisory | tsconfig.json, biome.json | create if missing, report drift otherwise |

`init` is then just `sync` on an empty directory — one code path, no separate
bootstrap flow.

## Seeds vs invariants

Boilerplate (hello-world `lib/index.ts`, `cli/index.ts`, the starter test) must
not be re-added after the user moves or deletes those files. But the guard is
structural, not tracked: every seed entry carries a `seedWhen` predicate, a pure
function of the current tree, meaning "has the user taken ownership of this slot
yet?":

- `lib/index.ts`, starter test → seed only when `lib/` has no `.ts` files at all
- `cli/index.ts` → seed only when `cli/` has no `.ts` files
- tsconfig, biome.json, hooks, package.json keys → unconditional (these cannot
  be "moved"; missing is always a defect)

The predicates fall out of the existing layout invariant ("at least one
entrypoint exists between cli/ and lib/"):

- entrypoint invariant violated and both slots pristine → seed the boilerplate
  (the old `init` case)
- entrypoint invariant violated and slots non-empty → FAIL finding; the user
  has restructured in a way that breaks the contract, and regenerating hello
  world would hide the real problem and add junk

Absent README/LICENCE is likewise a finding, not a regeneration — prose the user
removed stays removed.

No markers, no `seeded: [...]` key in package.json, nothing that can drift out
of sync with reality. Memory of "we already did this" lives in the project's own
structure.

## The check slice

The aggregate CI role of the old `lib-easy check` (layout, typecheck, lint,
tests) becomes sync's verification phase, run in both modes: after applying
fixes by default, and in `--check`. The `lib/check/` library stays exactly
where it is — sync calls the same `runChecks` pre-publish and the pre-push
hook already call, so there is one check registry and no duplicated logic.

What disappears is the command surface: there is no separate CI command to
remember to run. `sync --check` is the CI, which removes the "did you run
check?" class of failure — one command, one report.

## The pre-publish slice

Split the release-time checks by how fast they change:

- **Config checks** (package.json shape, README, engines vs running node,
  `checkBuild` is not the `exit 1` tripwire, npm ownership) drift slowly; they
  belong in sync, and pre-publish calls the same functions rather than
  re-implementing them. `lib/sync/findings.ts` is the single home, imported by
  both.
- **State checks** (clean tree, on main, upstream in sync, npm login) are only
  true at a moment in time; they stay in the release flow. A clean tree at sync
  time says nothing about publish time.

## Interface

```
lib-easy sync           apply + verify + report, exit 1 on findings or failed checks
lib-easy sync --check   report only, never writes — doctor and check, reborn as one mode
```

One report format throughout: `created` / `updated` / `kept` / `FAIL` lines for
convergence, `PASS` / `FAIL` lines for the verification phase. Exit contract:
0 means the project matches the contract and every check passes, 1 means it
doesn't.

## Deliberate omissions

- The version ledger (replaced by recomputation).
- The standalone `check` command surface — `sync --check` is the CI; pre-publish
  and the pre-push hook keep calling the check library directly.
- `npm install` inside sync — it updates the dependency range and tells the user
  to install. A mutating install inside a "sync" is slow and surprising.
- `validateNpmName` as a refusal — an invalid package name is a config finding,
  not a reason to refuse to sync.
- 1-to-1 behavioural parity with the old commands where a simpler rule suffices.

## Module layout

```
lib/sync/contract.ts   the desired state, derived from the running lib-easy
lib/sync/apply.ts      tier-aware writer (invariant / seeded / advisory)
lib/sync/findings.ts   config checks shared with the release flow
lib/check/             the retained verification engine (registry, layout, run)
lib/cli/sync.ts        orchestration, --check, reporting
```

The release flow imports `lib/sync/findings.ts` instead of duplicating its
checks, and sync, pre-publish and the pre-push hook share one check registry
under `lib/check/`. Roughly 300 new lines, replacing ~900 across the old
commands plus templates.
