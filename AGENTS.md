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
