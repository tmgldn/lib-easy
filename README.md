# lib-easy

An all-in-one toolchain for npm library development, consumed as a single devDependency.

TypeScript and Biome. Fast and simple. That's it. No ESLint, Prettier, Babel, bundler or Jest ecosystem.

There is no external CI: every check runs locally, wired through git and npm hooks, and releases are gated on those checks having just run.

## Install

```sh
npm install --save-dev lib-easy
npx lib-easy
```

Running `npx lib-easy` (or the shorter `le` alias) initialises a new project from the bundled
templates, or checks an existing one. Git hooks, npm hooks, package.json scripts and README
generation are all set up automatically and re-asserted on every run.

## Commands

- `le test [watch|coverage]` — run the test suite
- `le lint [summary]` — Biome, plus knip when it is installed
- `le fix [unsafe]` — apply safe (or unsafe) fixes
- `le build` — compile with TypeScript
- `le upgrade` — upgrade lib-easy one major at a time, migrating and committing each step

For a first migration from v0, run `npx lib-easy@1 upgrade` from a clean tree. The upgrade installs the exact migrating version itself, then commits the migrated files and regenerated README/badges.

### Build hooks

Managed projects can define two optional scripts:

```json
{
  "scripts": {
    "build-post": "npm run build:cjs-compat",
    "build-check": "node checkDist.mjs"
  }
}
```

`build-post` runs after the automatic TypeScript build and before export and bin validation. Use it for additional outputs such as CJS. `build-check` runs after that validation for project-specific behavioral checks.

The full order is clean, automatic build, `build-post`, export and bin validation, then `build-check`. Either script is skipped when absent. They are invoked with `node --run`, without npm's automatic pre/post lifecycle, so each runs exactly once per build.

## READMEs and Badges

This library enables badges for dynamic data, and dynamic parameters, which are generated dynamically upon releases.

## Releases

`npm publish` triggers a hook which runs many sanity checks on the project first.

It also handles tagging the git commit with the version.

## Licence

[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
