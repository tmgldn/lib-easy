/**
 * The gate's test reporter: yields every `test:coverage` summary as one JSON
 * line, which the runner routes to the destination file the gate passes via
 * `--test-reporter-destination`. Using the reporter event API (rather than
 * scraping the spec text) keeps the gate independent of output formatting.
 */
// biome-ignore lint/style/noDefaultExport: required by node's api
export default async function* reporter(
  source: AsyncIterable<{ type: string; data: unknown }>,
): AsyncGenerator<string> {
  for await (const event of source) {
    if (event.type === "test:coverage") {
      yield `${JSON.stringify((event.data as { summary?: unknown }).summary ?? null)}\n`;
    }
  }
}
