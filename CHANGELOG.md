# Changelog

## v0.1.0

### Features

- add --no-publish flag to the release flow
- absorb pub-time release flow, semver inference and npm name validation
- absorb msg-time commit linting and lint-time staged-file precommit
- adopt @types/node and drop hand-written ambient declarations
- dogfood lib-easy on itself with bootstrap, hooks, and real check-build
- upgrade codemod registry and publish flow guarded by check
- doctor verifies configs, check-build, and installed hooks
- generate changelog from conventional commits since the last tag
- build esm output with declarations and generated cli bins
- git hooks via core.hooksPath with commit-msg and pre-push
- real typecheck, lint, and tests checks in the aggregate check
- add init command with golden invariant test
- enforce repository layout with the typescript compiler api
- add commit message parser and test fixture helper
- bootstrap repo with stub cli, check registry, and shared configs
