# Changelog

## Unreleased

### Major changes (breaking)

- rename README source placeholders from `XZX_..._ZXZ` to `DYN_..._DYN` and boilerplate placeholders from `XZ_..._ZX` to `INIT_..._INIT`; projects on 0.x must run `lib-easy upgrade`
- add the `libEasySource` package.json contract: lib-easy hard-refuses to run when a project is one major behind, and refuses two or more majors behind with one-at-a-time advice
- the licence badge now shows only its value, taken from package.json `license`
- requires node `^22.18.0 || >=23.6.0` (native TypeScript stripping loads `badges.config.mts` resolvers)

### Feature updates

- add `lib-easy upgrade`: recursively upgrades one major at a time via npm, migrating, running sanity checks and committing each step, then runs the full check suite
- add `docs/badges.config.mts`: projects define custom badges (sync or async resolvers over a context of package.json plus measured values) and can override built-ins; lib-easy ships a default `badges.config.mts`
- README.md is kept read-only and regenerated on pre-push together with the badges, auto-committed
- releases verify via a fingerprint that the pre-push checks ran on the exact released state
- the pre-push hook no-ops during a release push

### Fixes and internal changes

- fix: version array printed as "0,7,1" in the behind-npm error message
- fix: remove a dead regex alternative in the badge image count check
- fix: stateful pre-release regex (g flag) in badge colours
- fix: badge SVGs use rounded coordinates and XML-escaped text
- package.json writes are atomic and skipped when unchanged
- package size is measured with a single `npm pack --dry-run --json`
