/**
 * lib-easy custom node:test reporter, used by `lib-easy prePublish` to read
 * test coverage silently. Prints exactly one integer to stdout: the overall
 * line coverage percentage (rounded). Nothing else may reach stdout, because
 * prePublish parses the whole stream with `Number.parseInt`.
 *
 * @license CC BY-NC-SA 4.0
 */

/** @type {import('node:test').TestReporter} */
export default async function* libEasyCoverageReporter(source) {
  let reported = false;
  for await (const event of source) {
    const percent = event.data?.summary?.totals?.coveredLinePercent;
    if (event.type === "test:coverage" && typeof percent === "number" && !reported) {
      reported = true;
      yield `${Math.round(percent)}`;
    }
  }
}
