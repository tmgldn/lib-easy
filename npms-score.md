# npm package score (npms): exact calculation and how to recreate it locally

This document is a faithful, self-contained description of how npms (npms.io)
computes a package's score, derived from the code in the npms-analyzer
repository. It is written so that an agent can re-implement the scoring locally
from a package's `package.json`, its repository, and public registry/GitHub
data.

Unlike a checklist-based score (points per criterion), the npms score is
**relative to the entire npm ecosystem**: a package is graded against every
other analyzed package, and the same package inputs produce different scores
as the ecosystem's distribution shifts. A faithful re-implementation
therefore needs two things: the *evaluation* formulas (section 3), which
turn raw data into per-metric values, and the *aggregation* of those values
across all packages (section 2), which turns them into scores.

Source of truth in the npms-analyzer repo:

- Final blend, weights and per-metric curve: `lib/scoring/score.js`
  (`buildScore`, `scoreQuality`, `scorePopularity`, `scoreMaintenance`,
  `calculateScore`)
- Cubic equation solver: `lib/scoring/util/paperNumerical.js`
  (`solveCubic`, vendored from Paper.js)
- Ecosystem aggregation (min/max/truncatedMean per metric):
  `lib/scoring/aggregate.js` (`calculateAggregation`)
- Scoring cycle orchestration: `cmd/scoring.js` (`prepare` -> `aggregate` ->
  `score all` -> `finalize`); index lifecycle in `lib/scoring/prepare.js` and
  `lib/scoring/finalize.js`
- Per-metric evaluation formulas: `lib/analyze/evaluate/quality.js`,
  `lib/analyze/evaluate/maintenance.js`, `lib/analyze/evaluate/popularity.js`
- Input collection: `lib/analyze/collect/metadata.js`,
  `lib/analyze/collect/npm.js`, `lib/analyze/collect/github.js`,
  `lib/analyze/collect/source.js`; time-window bucketing in
  `lib/analyze/collect/util/pointsToRanges.js`

## 1. The formula

The score is a float in [0, 1] (npms.io displays it as a percentage):

```
final = quality * 0.3 + popularity * 0.35 + maintenance * 0.35
```

The three sub-scores answer: is the package well made (quality, 30%), is it
popular (popularity, 35%), and is it actively maintained (maintenance, 35%)?

Each sub-score is a weighted mean (weights normalized by their sum) of 3-4
metric scores, each in [0, 1]:

| Sub-score | Metric | Weight | Relative weight |
|---|---|---|---|
| Quality | `carefulness` | 7 | 35% |
| Quality | `tests` | 7 | 35% |
| Quality | `health` | 4 | 20% |
| Quality | `branding` | 2 | 10% |
| Popularity | `communityInterest` | 2 | 40% |
| Popularity | `downloadsCount` | 2 | 40% |
| Popularity | `downloadsAcceleration` | 1 | 20% |
| Maintenance | `releasesFrequency` | 2 | 33.3% |
| Maintenance | `commitsFrequency` | 1 | 16.7% |
| Maintenance | `openIssues` | 1 | 16.7% |
| Maintenance | `issuesDistribution` | 2 | 33.3% |

`dependentsCount` was historically a 4th popularity metric; it was removed
from both the collection and the score because npm deprecated the CouchDB
view it relied on (repo commit "fix: remove dependentsCount"). It is still
present in the evaluation output, hardcoded to `0`.

Each metric score is produced by `calculateScore` (section 2), which positions
the package's raw evaluation value against the distribution of that same
value across all analyzed packages. The raw evaluation values are defined in
section 3.

Alongside the score, the analyzer stores informational **flags** that do not
feed into the numbers but are surfaced by npms.io:

- `deprecated`: the package.json `deprecated` string, if any
- `insecure`: the number of known vulnerabilities (npm security advisories)
- `unstable`: `true` when the latest version is `< 1.0.0` (loose semver)

## 2. The ecosystem-relative curve (calculateScore)

### 2.1 Aggregation

Once per scoring cycle, every stored evaluation of every analyzed package is
reduced into a single aggregation document (`scoring!aggregation` in CouchDB).
For each scalar metric in the evaluation output, it stores:

- `min`, `max`: the extremes
- `mean`, `median`: plain mean and median
- `truncatedMean`: the mean after trimming 1% of the values from each end
  (the trimmed values are the tail that would skew the curve)

Values are filtered before aggregating: any evaluation value `>= 0` is kept,
negatives are dropped (a negative value would score 0 anyway; the only metric
that can go negative is `downloadsAcceleration`). Consequently `min >= 0`.

### 2.2 The curve

For a raw evaluation value `value` and its aggregation, with a per-metric
constant `avgY`:

```
normValue = clamp((value - min) / max, 0, 1)
normMean  = clamp((truncatedMean - min) / max, 0, 1)
```

Solve the cubic (Paper.js `solveCubic`, root constrained to [0, 1]):

```
t^3 - 3*normMean*t^2 + 3*normMean*t - normValue = 0
```

Then the metric score is:

```
score = t^3 - 3*avgY*t^2 + 3*avgY*t
```

Geometrically this is a cubic Bezier curve with control points
`(0, 0), (normMean, avgY), (normMean, avgY), (1, 1)`: `t` parameterizes the
curve, `normValue` is the x-coordinate, and the score is the y-coordinate at
that point. (The code comment says the control points are
`(normValue, avgY)`; that is a typo in the comment - the implementation uses
`normMean`.) Intuition: a package sitting exactly at the ecosystem's trimmed
mean receives roughly `avgY`, the curve is monotonic, and it stays within
[0, 1].

`avgY` per metric (hardcoded in `lib/scoring/score.js`):

| Metric | avgY |
|---|---|
| quality.carefulness | 0.8 |
| quality.tests | 0.7 |
| all others (health, branding, popularity.*, maintenance.*) | 1 |

So an average package gets 0.7 on tests and 0.8 on carefulness, but exactly
1.0 on the metrics with `avgY = 1` - for those, being below the trimmed mean
drags the score down from 1, and being above it keeps it at most 1.

Quirks a faithful implementation must copy:

- Normalization divides by `max`, **not** `max - min`. Since negatives are
  filtered out, `min` is usually 0 and the formula degenerates to
  `value / max`, but when `min > 0` the result differs from a proper
  min-max normalization.
- If no root exists in [0, 1] the score throws `SCORE_CUBIC_MISMATCH`
  ("aggregation is incorrect"); during full rescoring these errors are
  logged and suppressed for that package.
- If a metric is all zeros across the ecosystem (`max == 0`), the division
  degenerates; the aggregation avoids this in practice.

## 3. The evaluations, exactly

All evaluation functions take the *collected* data (see section 4 for how each
input is gathered) and produce raw numbers, not normalized scores.

`normalizeValue` (the `normalize-value` package, v1.0.0) is used throughout:
it is a **piecewise-linear interpolation** between the given
`{ value, norm }` control points, and it **clamps** outside them (values below
the first point get the first `norm`, values above the last point get the last
`norm`).

Time-window counts are pre-aggregated into trailing ranges ending today
(UTC, start of day) for releases (buckets of 30/90/180/365/730 days) and
commits (7/30/90/180/365 days). Downloads are fetched for the last 365 days
ending yesterday and bucketed the same way (1/7/30/90/180/365 days).
Evaluators locate a range by its exact day span.

### 3.1 Quality

#### carefulness (0 to 1)

```
(license*0.33 + readme*0.38 + linters*0.13 + ignore*0.08 + changelog*0.08)
* conditioning
```

- `license` = 1 if package.json has a license that is (or corrects to) a
  valid SPDX expression; 0 otherwise
- `readme` = `normalizeValue(readmeSizeBytes, 0 -> 0, 400 -> 1)`; the summed
  size of the README in the package dir and, in mono-repos, the repo root
- `linters` = 1 if any linter configs are detected in the repo, else 0
- `ignore` = 1 if a `.npmignore` file exists OR package.json has a non-empty
  `files` array
- `changelog` = 1 if a changelog file is detected (package dir, else repo
  root)
- `conditioning` = 0 if the package is deprecated; 0.5 if the latest version
  is `< 1.0.0` (loose semver); else 1

#### tests (0 to 1)

```
testSize*0.6 + status*0.25 + coverage*0.15
```

Returns 0 if no source could be downloaded. Inputs:

- `testSize` = `normalizeValue(testsSizeBytes, 0 -> 0, 400 -> hasTestScript ? 1 : 0.5)`
- `status` = average over the GitHub commit statuses of the default branch
  head (deduplicated by `context`): `success` counts 1, `pending` 0.3,
  `error`/`failure` 0 (each divided by the number of statuses)
- `coverage` = the coverage ratio (0-1) parsed from the repo's coverage badge
  / service; 0 when unavailable

`hasTestScript` is true when `scripts.test` exists and does not contain
`"no test specified"` (npm's placeholder).

#### health (0 to 1)

Returns 1 if the package has no dependencies. Otherwise:

```
(outdated*0.5 + vulnerabilities*0.5) / (unlockedCount + 1)
```

- `outdated` = `normalizeValue(outdatedCount, 0 -> 1, max(2, deps/4) -> 0)`
  (david-dm style outdated check; a broken check counts *all* deps as
  outdated, an skipped check counts none)
- `vulnerabilities` = same shape, using the npm security advisories API for
  the exact latest version
- `unlockedCount` = number of dependency ranges that match the dummy version
  `1000000.0.0` (i.e. `*` or ranges like `>= 0.0.0`); 0 if
  `npm-shrinkwrap.json` exists. Each unlocked dependency divides the health
  score by one more.

#### branding (0 to 1)

```
homepage*0.4 + badges*0.6
```

- `homepage` = 1 if the repository host differs from the homepage host (a
  custom site rather than GitHub pages/repo URL), else 0
- `badges` = `normalizeValue(badgesCount, 0 -> 0, 4 -> 1)`; badges detected in
  the README(s) of the package dir and repo root, deduplicated

### 3.2 Popularity

#### communityInterest (0 to Infinity)

```
githubStars + npmStars + forks + subscribers + contributors
```

- `githubStars` = GitHub `stargazers_count`; `npmStars` = the number of users
  in the npm registry doc's `users` field
- `forks`, `subscribers` = GitHub `forks_count`, `subscribers_count`
- `contributors` = length of the GitHub contributors list (top 100)

Non-GitHub repositories contribute 0 to all GitHub-derived terms.

#### downloadsCount (0 to Infinity)

The downloads in the trailing 90-day range, divided by 3 - i.e. an average
30-day (monthly) download count.

#### downloadsAcceleration (-Infinity to +Infinity)

Daily download means per window (`meanX` = downloads in the X-day trailing
range / X):

```
0.25*(mean30 - mean90) + 0.25*(mean90 - mean180) + 0.5*(mean180 - mean365)
```

Positive means growing popularity. This is the only metric that can be
negative; negatives score 0 via the clamp in section 2 and are excluded from
the aggregation.

### 3.3 Maintenance

#### releasesFrequency (0 to 1)

Releases per quarter, averaged over trailing windows
(`meanX` = count in the X-day range / (X/90)):

```
quarterMean = mean30*0.25 + mean180*0.45 + mean365*0.2 + mean730*0.1
normalizeValue(quarterMean, 0 -> 0, 0.5 -> 0.5, 1 -> 0.75, 2 -> 1)
```

So ~1 release per quarter is worth 0.75, ~2 or more per quarter saturate at 1.

#### commitsFrequency (0 to 1)

Commits per month (`meanX` = count in the X-day range / (X/30)):

```
monthlyMean = mean30*0.35 + mean180*0.45 + mean365*0.2
normalizeValue(monthlyMean, 0 -> 0, 1 -> 0.7, 5 -> 0.9, 10 -> 1)
```

#### openIssues (0 to 1)

- Issues disabled on GitHub: 0.5, or 0.7 for forks (forks disable issues by
  default)
- No issues at all: 0.7
- Otherwise, `normalizeValue(openCount / count, 0.2 -> 1, 0.5 -> 0.5, 1 -> 0)`
  where `count`/`openCount` include pull requests. 20% or fewer open is a
  perfect score; everything open is 0.

#### issuesDistribution (0 to 1)

- Issues disabled: 0.5 (0.7 for forks); no issues: 0.7
- Otherwise, a weighted mean age of open issues (issues + PRs). Each age
  bucket's share of the total is multiplied by a conditioning factor
  `normalizeValue(ageInDays, 29 -> 1, 365 -> 5)` - i.e. issues open for a
  month count 1x, issues open for a year count 5x (clamped linearly between,
  and 5x beyond). The weighted mean (note: divided by the number of buckets,
  not by the total weight - copy this faithfully) is converted to days and
  normalized: `normalizeValue(days, 5 -> 1, 30 -> 0.7, 90 -> 0)`.

#### The "finished package" floor

If the package is *finished* - stable (`>= 1.0.0`), not deprecated, fewer
than 15 open issues, has a README, and has a test script - all four
maintenance evaluations are floored at 0.9. The rationale: a complete, stable
package does not need active maintenance to be trustworthy.

## 4. Input collection, per input

The collectors run per package, on the latest published version:

- **metadata** (`collect/metadata.js`): registry doc + normalized package.json.
  Notable derived fields: `license` (SPDX-corrected, `null` if invalid),
  `releases` (release dates from the registry `time` map, bucketed),
  `hasTestScript`, `hasSelectiveFiles` (non-empty `files` array),
  `deprecated`.
- **npm** (`collect/npm.js`): downloads for the last 365 days from
  `api.npmjs.org` (bucketed), npm stars (`users` field size).
- **github** (`collect/github.js`): only for GitHub-hosted repos; repo info
  (stars/forks/subscribers, `forkOf`, homepage, issues-enabled), top-100
  contributors, commit activity, issue stats (counts + age distribution,
  issues + PRs merged), commit statuses of the default branch head.
  Non-GitHub or unavailable repos collect nothing here.
- **source** (`collect/source.js`): from the downloaded tarball and git
  clone - README/test file sizes, `.npmignore` and `npm-shrinkwrap.json`
  presence, changelog detection, linter detection (package dir and repo
  root), README badge detection, code coverage (via coverage badges), and
  external tools: david for outdated dependencies, the npm security
  advisories API for vulnerabilities.

Mono-repos: file checks prefer the package directory inside the repo and
fall back to the repository root (README sizes are summed; badges/linters are
unioned).

If an evaluator is missing a required time range (e.g. a package too new to
have a 180-day commits entry), the analysis throws; the failed analysis is
saved with an `error` field and empty collected data (`version 0.0.0`), which
scores near zero and carries no flags.

## 5. The scoring cycle

The `scoring` command runs an endless cycle (default delay 3 hours):

1. **prepare**: create a fresh Elasticsearch index `npms-<timestamp>`, point
   the `npms-new` alias at it.
2. **aggregate**: reduce all stored evaluations into the aggregation
   document (section 2.1).
3. **score all**: iterate every stored analysis and store its score (section
   1-2) in the new index. (An individual package re-analyzed outside the
   cycle is scored immediately using the *previous* aggregation.)
4. **finalize**: atomically swap the `npms-current` alias to the new index
   and delete the old one.

The `npms-current` index is what the npms.io website and API (the sibling
`npms-api` project) read.

## 6. Local reproduction recipe

1. Gather raw inputs (section 4): the registry metadata
   (`GET https://registry.npmjs.org/<name>` - version, `time` map,
   `users`), downloads (`GET https://api.npmjs.org/downloads/range/...`),
   GitHub API data (stars/forks/subscribers/contributors/commit activity/
   issues/commit statuses), and the package source (tarball + repo clone:
   file sizes, linters, badges, changelog, coverage badge, outdated deps,
   vulnerabilities).
2. Compute the evaluations per section 3. These are absolute numbers and
   fully reproducible offline (modulo live GitHub/registry data).
3. Combine with the sub-score weights from section 1 *without* the curve, if
   you only need a rough, absolute 0-1 estimate of quality/maintenance
   (popularity is meaningless without the ecosystem context).
4. For the real score you need the ecosystem aggregation (section 2), which
   only exists inside the analyzer. Practically: fetch the published score
   (section 7) and diff your local evaluation against the API's
   `evaluation` block to verify your section-3 implementation.

## 7. Verification oracle

For an already-analyzed package, the public npms API exposes every
intermediate value, so a local implementation can be checked against it:

- `GET https://api.npms.io/v2/package/<name>` returns:
  - `evaluation`: the raw per-metric evaluation values (quality, popularity,
    maintenance subtrees) - exactly the section 3 outputs
  - `score.final` and `score.detail.{quality, popularity, maintenance}`:
    the post-curve sub-scores and the final blend
  - `flags`: deprecated / insecure / unstable
- The data is refreshed per scoring cycle (default every 3 hours) plus on
  every re-analysis of the package.

## 8. Edge cases worth knowing

- The score is *relative*: identical inputs score differently as the
  ecosystem's aggregation shifts. Never hardcode expected final scores.
- A package with zero releases/commits/downloads entries yet (very new)
  evaluates those metrics at 0.
- GitHub-dependent metrics are 0 for packages with no repository, a
  non-GitHub repository, or an unavailable one; this alone caps quality
  (tests, branding) and popularity hard.
- Deprecation zeroes carefulness; a `< 1.0.0` version halves it (and sets
  the `unstable` flag) - but the finished-package floor can still lift
  maintenance to 0.9.
- `npm-shrinkwrap.json` counts as having all dependencies locked.
- Invalid semver ranges in `dependencies` are not counted as unlocked.
- The issues metrics count pull requests as issues, everywhere.
- A finished package (stable + not deprecated + <15 open issues + README +
  tests) never scores below 0.9 on any maintenance metric.
- `readmeSize`/`testsSize` are file sizes in bytes; 400 bytes already
  saturates the README and test-size normalization - the threshold is
  "has a real README", not "has a long one".
- The `downloadsCount` evaluation is a 30-day count (90-day range / 3), not
  the raw monthly downloads of the last 30 days.
