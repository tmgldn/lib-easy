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
