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

I want many lightweight checks, without external npm libraries.

There is **no external CI**. All checks must run locally and are wired through git and npm hooks,
and publish checks run inside the pre-publish flow. There is only the minimum configuration
possible, with defaults inferred from the environment or provided through extra keys in package.json.

## Repository layout

The layout structure is fixed.

- `cli` contains cli entrypoints. `cli/index.ts` is the same as the npm name. x.ts creates an x binary.
  These entrypoint files contain only `export from` statements.
  The CLI binary files (starting with #!/usr/bin/env node) are generated automatically from this file
  by lib-easy during the build step.
  If cli folder is missing or empty, no cli is generated; it is not considered necessary for a lib.
- `lib` contains all the actual logic of the library. `lib/index.ts` is direct, any other file `lib/x.ts` is `npm-lib-name/x`, lib/(subdirs) contain the business logic.
- At least one entrypoint is needed between cli and lib, but it is possible for a cli only or api only library.
- test files are `lib/**/*.test.ts`
- The dev environment is minimum: node >= 20.1.0 (for --experimental-test-coverage)
- All logic in .scripts folders is moved into this package, except checkBuild, which is project specific.
- Repo has scripts:
  - `"dev": "lib-easy dev"` (runs `node --test --watch`)
  - `"coverage": "lib-easy coverage"` (runs `node --test --experimental-test-coverage`)
  - `"build": "lib-easy build"`
  - `"checkBuild": "exit 1"` — deliberate tripwire, forcing each lib to implement its own
    project-specific checkBuild
  - `"prepublishOnly": "lib-easy pre-publish"` — `npm publish` runs the release flow itself
- The project package.json carries `"allowScripts": { "lib-easy": "*" }`, allowing lib-easy's lifecycle
  scripts for every version
- Build output is **ESM only**, with `.d.ts` type declarations. No CJS output, no bundling.

The lib-easy repository itself can run its own scripts on itself, from source (`node lib/cli/run.ts ...`).
