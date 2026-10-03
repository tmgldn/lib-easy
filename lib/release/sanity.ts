/**
 * Package.json sanity checks before a release, absorbing pub-time's release
 * rules: the fields npm users rely on must exist and be non-placeholder.
 */

export interface PackageJsonLike {
  name?: string;
  version?: string;
  description?: string;
  license?: string;
  homepage?: string;
  files?: string[];
  keywords?: string[];
  engines?: { node?: string };
  scripts?: Record<string, string>;
  author?: string | { name?: string; email?: string; url?: string };
  exports?: unknown;
  bin?: Record<string, string>;
}

export interface SanityResult {
  errors: string[];
}

/** A README must have at least this many characters to count as real. */
export const MIN_README_LENGTH = 800;

/** The minimum number of keywords for discoverability. */
export const MIN_KEYWORDS = 7;

/** A description must have at least this many characters to count as real. */
export const MIN_DESCRIPTION_LENGTH = 10;

export function sanityCheckPackageJson(pkg: PackageJsonLike, readme: string | null): SanityResult {
  const errors: string[] = [];
  if (pkg.name === undefined) {
    errors.push("package.json should have a name");
  }
  if (pkg.files === undefined) {
    errors.push("package.json should include a files array");
  }
  if (pkg.license === undefined) {
    errors.push("package.json needs a licence");
  }
  if (pkg.homepage === undefined) {
    errors.push("package.json should have a homepage pointed to the git repo");
  }
  if (pkg.engines?.node === undefined) {
    errors.push("package.json should specify the node version it is compatible with");
  }
  if ((pkg.description?.length ?? 0) < MIN_DESCRIPTION_LENGTH) {
    errors.push(`package.json should have a short description (${MIN_DESCRIPTION_LENGTH}+ chars)`);
  }
  if (pkg.keywords === undefined || pkg.keywords.length < MIN_KEYWORDS) {
    errors.push(`package.json should have at least ${MIN_KEYWORDS} keywords`);
  }
  if (pkg.scripts?.test === undefined || pkg.scripts.test.includes("no test specified")) {
    errors.push("package.json should include a test script");
  }
  if (pkg.scripts?.build === undefined) {
    errors.push("package.json should include a build script");
  }
  if (pkg.scripts?.["check-build"] === undefined) {
    errors.push('package.json should include a "check-build" script');
  }
  if (pkg.scripts?.prepublishOnly === undefined) {
    errors.push('package.json should include a "prepublishOnly" script');
  }
  if (readme === null || readme.length < MIN_README_LENGTH) {
    errors.push(`project should contain a README.md (with ${MIN_README_LENGTH}+ chars)`);
  }
  return { errors };
}
