# JSR package score: exact calculation and how to recreate it locally

This document is a faithful, self-contained description of how JSR computes a
package's score, derived from the code in this repository. It is written so that
an agent can re-implement the scoring locally (e.g. in a pre-push hook) from the
root of a JSR package, without access to the JSR API server.

Source of truth in this repo:

- Point table and percentage: `api/src/api/types.rs` (`ApiPackageScore`, lines 351-448)
- Input computation at publish time: `api/src/analysis.rs` (`generate_score`, `entrypoints_missing_module_doc`, `percentage_of_symbols_with_docs`, lines 302-505)
- Stored per-version metadata: `crates/jsr_types/src/models.rs` (`PackageVersionMeta`, line 519)
- README file predicate: `crates/jsr_types/src/ids.rs` (`is_readme`, line 951)
- Which version is scored: `api/src/db/sql_fragments.rs` (lines 38-39)

## 1. The formula

The score is an integer point total, converted to a percentage:

```
percentage = min(floor(total * 100 / 17), 100)   // 32-bit unsigned integer math
```

The divisor 17 is the constant `ApiPackageScore::MAX_SCORE`. Note a quirk in
the code: the criteria below sum to a maximum of 18 points, not 17 (see the
runtime rows: two runtimes earn both runtime points). This is benign - the
`min(..., 100)` cap means 17 and 18 points both yield 100% - but a faithful
implementation must use 17 as the divisor, not 18.

`ApiPackage.score` (what the registry API returns as `score`) is `null` if the
package has no scored version; otherwise it is the percentage above.

Point table (order of evaluation in the code, but only the sum matters):

| # | Criterion | Points |
|---|-----------|--------|
| 1 | `has_readme` | 2 |
| 2 | `has_readme_examples` | 1 |
| 3 | `all_entrypoints_docs` | 1 |
| 4 | `has_provenance` | 1 |
| 5 | `percentage_documented_symbols` | floor(min(pct / 0.8, 1.0) * 5), i.e. 0-5 |
| 6 | `all_fast_check` | 5 |
| 7 | `has_description` | 1 |
| 8 | at least 1 compatible runtime | 1 |
| 9 | at least 2 compatible runtimes | 1 |
| | **Maximum achievable** | **18** (divisor for the percentage: 17) |

Everything is a simple sum of independent booleans; there are no weights,
interactions, or rounding beyond the one documented floor.

## 2. Which version is scored

Criteria 1-6 are version metadata (`PackageVersionMeta`) stored per published
version. The registry uses the metadata of the **latest version**, where
"latest" is the highest semver among versions that are **not yanked** and **not
prereleases** (prerelease = version string contains a `-`). If no such version
exists, the package has no score (`null`).

So when recreating locally: score the version that `deno publish` would create
next, i.e. the package as it currently sits in the working tree.

## 3. Inputs, exactly

All "meta" inputs are computed by the registry at publish time from the
tarball that `deno publish` uploads. Definitions below use:

- **Exports**: the `exports` map of the package config (`deno.json` /
  `jsr.json`). Each key maps to a file (e.g. `"." -> "./mod.ts"`).
- **Main entrypoint**: the file mapped to the `"."` export.
- **Entrypoints / roots**: every file listed in the `exports` map.
- **Module doc**: the file-level JSDoc of a module - a `/** ... */` comment at
  the top of the file, before any code. `deno doc --json` reports it as the
  `moduleDoc` node for the file.

### 3.1 `has_readme` (+2)

True if either:

1. The published files contain a README file (see predicate below), OR
2. The main entrypoint's module doc exists and is non-empty.

README file predicate (`is_readme` in `crates/jsr_types/src/ids.rs`):
- located directly at the package root (no subdirectory),
- file stem is `readme` (case-insensitive; `Readme.md`, `README.MD` all match),
- extension is one of `md`, `txt`, `markdown` (case-insensitive).

Note: the file must actually be included in what `deno publish` uploads (i.e.
not gitignored / not excluded by config `exclude` rules).

### 3.2 `has_readme_examples` (+1)

True if any of:

1. The README bytes contain the substring ```` ``` ```` or `~~~` (a fenced code
   block anywhere in the file), OR
2. The README matches the regex `\n\s*?\n( {4}|\t)[^\S\n]*\S` - i.e. after a
   blank line there is a line indented with 4 spaces or a tab that contains
   non-whitespace content (a Markdown indented code block), OR
3. The main entrypoint's module doc text contains ```` ``` ```` or `~~~`, OR
4. The main entrypoint's module doc has an `@example` tag.

### 3.3 `all_entrypoints_docs` (+1)

For every entrypoint file (all `exports` targets), except files ending in
`.wasm` or `.json`: the file's module doc must be non-empty. Exception: the
main entrypoint (`"."`) may have an empty module doc if a README file exists
(criterion 3.1, condition 1).

`entrypoints_without_docs` is the list of export keys failing this check (the
export key from the config; the file path if it cannot be matched), capped at
100 entries. The scored boolean is simply "this list is empty" (the cap does
not affect the boolean).

Only the entrypoint files themselves are checked - their file-level JSDoc -
not transitive imports.

### 3.4 `percentage_documented_symbols` (0-5 points)

Let `p` = fraction of exported symbol declarations that have non-empty JSDoc,
computed as follows:

- Consider the symbols exported from each entrypoint (symbols re-exported from
  other local files appear at the entrypoint that re-exports them; a symbol
  re-exported from two entrypoints is counted once per entrypoint).
- Skip entrypoint files ending in `.wasm` or `.json` entirely.
- For each symbol, take its declarations and drop:
  - declarations of kind `private`,
  - re-export *reference* declarations (the docs live on the target
    declaration, which is the one counted; this prevents double-counting
    re-exports as undocumented),
  - for function overload groups (more than one non-private declaration and
    all of them functions): the implementation signature (the one with a
    body) - only the overload signatures are counted.
- Each remaining declaration counts once toward `total`; it counts toward
  `documented` if its JSDoc is non-empty.

If `total == 0`, then `p = 1.0` (a package with no exportable symbols counts
as fully documented). Otherwise `p = documented / total`.

Points: `floor(min(p / 0.8, 1.0) * 5)`. You only need 80% documented symbols
for all 5 points. Concretely: `p >= 0.8` -> 5, `p >= 0.64` -> 4,
`p >= 0.48` -> 3, `p >= 0.32` -> 2, `p > 0` -> 1, `p == 0` -> 0.

### 3.5 `all_fast_check` (+5)

True if every JS entrypoint root either

- has a sibling type dependency (a corresponding `.d.ts` file / types
  directive), or
- passes the JSR "fast check" (no slow types) - the same check that
  `deno publish` reports as "slow types" errors.

Vacuously true if there are no JS entrypoint roots (e.g. only `.wasm`/`.json`
exports, or an empty exports map). Fast check is transitive: an entrypoint
only passes if every local module it (transitively) imports also passes.

### 3.6 `has_provenance` (+1)

Cannot be computed from the package tree. At publish time the registry stores
`has_provenance: false`, and flips it to `true` only if a valid Sigstore
provenance statement (produced by GitHub Actions with `--provenance`) is
attached within 2 minutes of the version being published
(`Database::insert_provenance_statement` in `api/src/db/database.rs`). For a
local, pre-push estimate: treat it as `false` (subtract 1 point / 5.9 percent
from the ceiling), or fetch the live value from the registry (section 5).

### 3.7 `has_description` (+1, package-wide)

True if the package's **registry-stored description** is non-empty. This is
the description set on the jsr.io website / via the API - it is NOT read from
`deno.json`. If the package is not yet published, assume a non-empty
description is intended (or treat as false for a conservative estimate).

### 3.8 Runtime compatibility (+1 for >=1, +1 for >=2)

Count how many of the five runtime keys in the package's registry-stored
`runtimeCompat` object are exactly `true`: `deno`, `node`, `bun`, `browser`,
`workerd`. (Missing keys and `false` do not count.)

- count >= 1 -> +1
- count >= 2 -> +1 (cumulative, so 2+ compatible runtimes are worth 2 points)

Like the description, `runtimeCompat` is registry state (patched by the
publishing CLI / website), not part of the package config. For a local
estimate, fetch it from the registry for an existing package (section 5), or
apply your own expectation.

## 4. Local reproduction recipe (from the package root)

1. Read the package config (`deno.json`, or `jsr.json`): get `name`,
   `version`, and the `exports` map. Resolve entrypoint files relative to the
   config.
2. `has_readme`: look for a file at the root whose stem is `readme`
   (case-insensitive) with extension `md`/`txt`/`markdown`. Also check whether
   the main entrypoint has a non-empty file-level JSDoc.
3. `has_readme_examples`: search the README bytes for ```` ``` ```` / `~~~`,
   apply the indented-code-block regex, and check the main entrypoint module
   doc for ```` ``` ```` / `~~~` or an `@example` tag.
4. Module docs and symbols: run `deno doc --json <each entrypoint file>`. From
   the JSON output:
   - the `moduleDoc` node's JSDoc gives each entrypoint's module doc
     (criteria 3.1 condition 2, 3.2 conditions 3-4, and 3.3);
   - the exported symbol nodes (with their JSDoc, after inlining re-exported
     symbols at their target declarations) give the inputs for 3.4. Apply the
     declaration-counting rules from 3.4 exactly: skip private declarations,
     skip re-export references, skip overload implementation signatures.
5. `all_fast_check`: run `deno publish --dry-run --allow-dirty` (in CI:
   also `--no-provenance` if needed) and check it exits without slow-types
   or other errors. Note this also validates the config and exports map.
6. `has_provenance`: assume `false` locally.
7. `has_description` and `runtimeCompat`: fetch from the registry for the
   published package (section 5), or use your intended values for a
   pre-publication estimate.
8. Sum the points per the table in section 1, then compute
   `min(floor(total * 100 / 17), 100)`.

## 5. Verification oracle

For an already-published package, the registry exposes the exact inputs and
total, so a local implementation can be checked against it:

- `GET https://jsr.io/api/scopes/{scope}/packages/{name}/score` returns the
  full `ApiPackageScore` breakdown: every boolean from section 3,
  `percentageDocumentedSymbols`, `entrypointsWithoutDocs`, and `total` (0-18).
- `GET https://jsr.io/api/scopes/{scope}/packages/{name}` returns
  `description`, `runtimeCompat`, and `score` (the percentage, `null` when
  the package has no scored version).
- Badge: `https://jsr.io/badges/@{scope}/{name}/score`.

The server recomputes the score from the stored metadata on every request;
there is no cached score to drift from.

## 6. Edge cases worth knowing

- A package with zero exported symbols gets `p = 1.0` and therefore all 5
  documentation points.
- `all_fast_check` is vacuously true with no JS entrypoints.
- Only the file-level JSDoc of entrypoint files counts for
  `all_entrypoints_docs`; JSDoc on individual symbols does not help there.
- A symbol re-exported from multiple entrypoints is counted once per
  entrypoint in `percentage_documented_symbols`.
- The README must be at the root of the package; `docs/README.md` does not
  count.
- Point 5 uses single-precision float math server-side
  (`(pct / 0.8).min(1.0) * 5`, floored). The 0.8/0.64/... thresholds above are
  exact for any `p` an implementation will realistically produce.
