# lib-easy

An all-in-one toolchain for npm library development, consumed as a single devDependency. TypeScript and Biome build and check the code; everything else uses Node built-ins, so there is no ESLint, Prettier, Babel, bundler or Jest ecosystem to keep up to date. There is no external CI: every check runs locally, wired through git and npm hooks, and releases are gated on those checks having just run.

## Install

```sh
npm install --save-dev lib-easy
npx lib-easy
```

Running `npx lib-easy` (or the shorter `le` alias) initialises a new project from the bundled templates, or checks an existing one. Git hooks, npm hooks, package.json scripts and README generation are all set up automatically and re-asserted on every run.

## Commands

- `le test [watch|coverage]` — run the test suite
- `le lint [summary]` — Biome, plus knip when it is installed
- `le fix [unsafe]` — apply safe (or unsafe) fixes
- `le build` — compile with TypeScript
- `le upgrade` — upgrade lib-easy one major at a time, migrating and committing each step

The remaining commands are imposed entry points rather than things you type yourself: git hooks call `le git-hook pre-push` (also `pre-commit` and `commit-msg`), and npm calls `le npm-hook prepublishOnly` when you run `npm publish`.

## Badges

New projects get a README generated from `docs/SOURCE.md` and a project-owned `docs/badges.config.mts` containing the standard badge definitions and colour rules. Edit, replace or remove any entry, including `npm`, `types`, `dependencies`, `size`, `licence` and `coverage`: lib-easy has no built-in badge resolvers or reserved keys. The 0→1 upgrade creates a missing config from the template without overwriting an existing one.

Keys are camelCase and match their placeholders by conversion (`DYN_BADGE_MY_BADGE_DYN` matches `myBadge`). Resolvers take no arguments, so import what you need — your own data via `fetch`, package.json via `node:fs`, or lib-easy's exposed measurements (`coveragePercent()`, `installSize()`, `pkgJson()` from `lib-easy/measurements`). Entries may also set `label`, `alt` and `colour` (a string or a function of the resolved value).

Add project-specific entries to the default-exported object:

```ts
// inside docs/badges.config.mts
downloads: {
  resolve: async () => {
    const response = await fetch("https://api.example.com/downloads");
    const data = (await response.json()) as { weekly: number };
    return String(data.weekly);
  },
  label: "dl/wk",
  alt: "dl",
},
```

## Releases

`npm publish` runs the whole release flow: the pre-push checks must have verifiably just run on this exact state, the changelog is drafted from conventional commits, the version is bumped, and the release is committed, tagged and pushed before the package is uploaded.

## Contributing

- PRs welcome and accepted; issues also very welcome
- Commits follow conventional commits, as the changelog is generated from them
- Run `npm test`, `npm run check` and `npm run build` before pushing
- Prose and documentation use British English (en-GB); the package.json `license` key keeps its American spelling because npm requires that exact key
- Treat others with common courtesy and respect

## Licence

[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
