export async function prePush(): Promise<void> {
  // - typecheck
  // - knip
  // - count lines: npx --quiet biome check --reporter=concise
  //   - gt 15 errors = concise
  //   - gt 30 errors = summary
  // - biome ci --max-diagnostics=none
  // - unit tests, show coverage but don't save

  // blocking only on main with pre-push

  await console.log("prePush");
}
