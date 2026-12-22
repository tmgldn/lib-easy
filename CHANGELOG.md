# Changelog

## Unreleased

### Major changes (breaking)

- rename README source placeholders from `XZX_..._ZXZ` to `DYN_..._DYN` and boilerplate placeholders from `XZ_..._ZX` to `INIT_..._INIT`; projects on 0.x must run `lib-easy upgrade`
- add the `libEasySource` package.json contract: lib-easy hard-refuses to run when a project is one major behind, and refuses two or more majors behind with one-at-a-time advice
- the template's licence badge now shows only its value, taken from package.json `license`
- requires node `^22.18.0 || >=23.6.0` (native TypeScript stripping loads `docs/badges.config.mts` resolvers)
- hook commands are namespaced as imposed entry points: `le npm-hook prepublishOnly` and `le git-hook pre-push|pre-commit|commit-msg` replace `prePublish`/`prePush`/`preCommit`/`commitMsg`; the 0→1 migration rewrites script values, and hook scripts are re-asserted on every run so stale commands self-heal
- prePublish hard-requires `"type": "module"` and an exports map (ESM-only projects)
- remove the shipped default badges config and the `lib-easy/badges.config` export: every badge definition and colour rule now lives in the downstream, project-owned `docs/badges.config.mts`; lib-easy has no built-in keys or resolvers, standard keys are ordinary overridable entries, and resolvers take no context argument
- badge measurements are lazy and on demand — coverage and install size are computed only when a resolver uses them, exposed as memoized functions from `lib-easy/measurements`; the prePublish low-coverage warning is removed

### Feature updates

- add `lib-easy upgrade`: recursively upgrades one major at a time via npm, migrating, running sanity checks and committing each step, then runs the full check suite
- add `docs/badges.config.mts`: new projects receive the standard npm, types, dependencies, size, licence and coverage definitions as editable project code, using no-arg resolvers and helpers from `lib-easy/measurements`; keys are camelCase, mapped from their SCREAMING_SNAKE_CASE placeholders (`DYN_BADGE_MY_BADGE_DYN` ↔ `myBadge`), and entries support `label`, `alt` and generic `colour` styling
- the 0→1 migration creates a missing `docs/badges.config.mts` from the template without overwriting an existing project config
- the template's size badge now shows install size: the package's own unpacked size plus every production dependency's registry unpacked size, cached per name@version in .git/lib-easy-size-cache.json (falling back to the installed directory); pill label renamed to `install size`
- README.md is kept read-only and regenerated on pre-push together with the badges, auto-committed
- releases verify via a fingerprint that the pre-push checks ran on the exact released state
- the pre-push hook no-ops during a release push

### Fixes and internal changes

- fix: `lib-easy upgrade` now guards the user's tree before running sanity checks, so lib-easy's own script rewrites cannot block the migration
- fix: version array printed as "0,7,1" in the behind-npm error message
- fix: remove a dead regex alternative in the badge image count check
- fix: stateful pre-release regex (g flag) in badge colours
- fix: badge SVGs use rounded coordinates and XML-escaped text
- fix: prePublish badge counter now counts multi-word (screaming snake) badge placeholders
- package.json writes are atomic and skipped when unchanged
- package size is measured with a single `npm pack --dry-run --json`
