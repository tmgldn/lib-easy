# AGENTS.md

## What this package is

`lib-easy` is an all-in-one toolchain for npm library development, consumed as a single `devDependency`.

I want a robust set of checks on each project, to make it as low maintenance as reasonably practicable.

I also want to minimise third-party dependencies. Runtime dependencies in consumer libs are not
forbidden. However, beyond typescript, biome, and @types/node (types only), lib-easy itself has no
extra dependencies. Node types come from @types/node, not from hand-written ambient declarations.

Hard constraint: **TypeScript 7 and Biome are the only tools used to build npm packages.** No
ESLint, no Prettier, no Babel, no bundler, no Jest ecosystem. TypeScript 7 is available today and is
used as-is. Everything else must be achievable with Node built-ins (`node:fs/promises`,
`node:child_process`, `node:path/posix`, `node:module`, etc.).

There is **no external CI**. All checks must run locally and are wired through git and npm hooks,
and publish checks run inside the prePublish flow. There is only the minimum configuration
possible, with defaults inferred from the environment or provided through extra keys in package.json.

## Sync: converge, don't migrate

`lib-easy sync` converges a project onto the contract the running lib-easy computes itself:
read contract → diff → apply safe fixes → run the checks → report. It is idempotent by
construction — a second run is a no-op.

## Repository layout

The layout structure is fixed.

- `cli` contains optional cli entrypoints. `cli/index.ts` is the same as the npm name. x.ts creates an
  x binary. These entrypoint files contain only `export from` statements. A cli folder is not
  necessary for a lib: the same source file can be both the cli and the api entrypoint, the pattern
  of `src/cli/run.ts` in this repository — export `run` for the api, start the file with the
  shebang, and guard a direct-run block with `import.meta.main`.
- package.json `exports` and `bin` are the source of truth for entrypoints, not the filesystem.
  Every dist file they name is checked against its source equivalent in `src` (or `cli`); a `bin`
  target's source must start with the `#!/usr/bin/env node` shebang, and the build sets the compiled
  file to 0o755. No bin files are generated and there is no `dist/bin`: the compiled entrypoint
  is the bin.
- `src` contains all the actual logic of the library. `src/index.ts` is direct, any other file `src/x.ts` is `npm-lib-name/x`, src/(subdirs) contain the business logic.
- At least one entrypoint is needed between cli and src, but it is possible for a cli only or api only library.
- test files are `src/**/*.test.ts`
- The dev environment is minimum: node >= 20.1.0 (for --experimental-test-coverage)
- All logic in .scripts folders is moved into this package, except checkBuild, which is project specific.
- Repo has scripts:
  - `"dev": "lib-easy dev"` (runs `node --test --watch`)
  - `"coverage": "lib-easy coverage"` (runs `node --test --experimental-test-coverage`)
  - `"test": "node --test \"src/**/*.test.ts\""`
  - `"build": "lib-easy build"`
  - `"checkBuild": "node --test dist/src/index.test.js"` — the template default: a single test
    of the boilerplate package through its one cli+api entrypoint, against the build
    output; each lib replaces it with its own project-specific checkBuild
  - `"prepublishOnly": "lib-easy prePublish"` — `npm publish` runs the release flow itself
- The project package.json carries `"allowScripts": { "lib-easy": "*" }`, allowing lib-easy's lifecycle
  scripts for every version
- Build output is **ESM only**, with `.d.ts` type declarations. No CJS output, no bundling.

lib-easy does **not** use itself. Nothing in this repository uses lib-easy code to build or
maintain the repository: the build is plain `tsc -p tsconfig.build.json`, the `lib-easy` bin is
a checked-in static shim (`bin/lib-easy.js`, not generated), and the release flow's version
bump, changelog, commit, tag and push are done manually by the maintainer.
