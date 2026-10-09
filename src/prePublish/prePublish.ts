export async function prePublish(): Promise<void> {
  await console.log("prePublish");

  // - biome ci --error-on-warnings --max-diagnostics=none (default reporter)
  // - presence and appropriate usage of key open source files and pkg json fields
  // - build
  // - check build
  // - generate coverage and save
  // - update changelog
  // - update readme.md with dynamic data
}

// biome-ignore lint/suspicious/noUnusedExpressions: <explanation>
`
- a non-empty file-level JSDoc module doc on the **main entrypoint** (the
  '"."' export of package.json 'exports').
  - JSDoc must be a '/** ... */' block adjacent to the declaration; a '//'
    comment or a blank line between them does not count.
- the main entrypoint's module doc contains \`\`\`, or an
  '@example' tag.
- Export targets are mapped back to source: './dist/src/x.js' resolves to
  'src/x.ts' (dist path segments stripped, '.js' swapped to '.ts', or
  'index.ts' appended). If a target resolves to no file, it is skipped.
- 'version' >= 1.0.0
- Every JS/TS entrypoint resolved from the package.json 'exports' map must
  have a non-empty module doc: a '/** ... */' comment as the **first thing in
  the file** (only a shebang may precede it).
- At least 80% of the package's exported symbols must have non-empty JSDoc.
  - JSDoc must be a '/** ... */' block adjacent to the declaration; a '//'
    comment or a blank line between them does not count. Presumably includes
    exported types.
- a root file matching 'changelog' (case-insensitive), optionally '.md'/'.txt'/'.markdown'
- sum of size of files matching '*.test.*' >= 400 bytes
- a 'scripts.test' that does not contain npm's 'no test specified' placeholder
- avoid deps with: '""', '*', 'x', 'latest', '>=', '>0', '>=0', '>=0.0.0'
- 'homepage' and 'repository' both specified but not same domain host
- at least 4 different badge image URLs in README
  - badge is any URL ending in '.svg' or 'badge.' anywhere in it
`;

// in lib-easy
// tsconfig.json (no implicit any)
// biome.json (no implicit export types)
// template readme logic

// throw if any of {bin,main,exports} cannot resolve to real files
// ensure everything else
// install minimum wiring for lib-easy to function, merging where possible, replacing when not

// CHANGELOG.md file
//  licence banner injection, also shebang injection
