import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { bannerComment, injectBanners } from "./release.ts";
import { type PackageJsonLike, sanityCheckPackageJson } from "./sanity.ts";

const HEALTHY: PackageJsonLike = {
  name: "demo-lib",
  description: "A demo library",
  license: "Apache-2.0",
  homepage: "https://github.com/example/demo-lib",
  files: ["dist"],
  keywords: ["demo", "library", "test", "sample", "example", "tool", "cli"],
  engines: { node: ">=20.1.0" },
  scripts: { test: "node --test", build: "lib-easy build", "check-build": "node dist/x.js" },
};

const LONG_README = `${"A demo library. ".repeat(60)}\n`;

describe("sanityCheckPackageJson", () => {
  test("a complete package.json and readme pass", () => {
    const result = sanityCheckPackageJson(HEALTHY, LONG_README);
    deepStrictEqual(result.errors, []);
  });

  test("every missing field is reported", () => {
    const result = sanityCheckPackageJson({}, null);
    strictEqual(result.errors.includes("package.json should have a name"), true);
    strictEqual(result.errors.includes("package.json should include a files array"), true);
    strictEqual(result.errors.includes("package.json needs a licence"), true);
    strictEqual(
      result.errors.includes("package.json should have a homepage pointed to the git repo"),
      true,
    );
    strictEqual(result.errors.length >= 9, true);
  });

  test("placeholder test scripts are rejected", () => {
    const result = sanityCheckPackageJson(
      { ...HEALTHY, scripts: { ...HEALTHY.scripts, test: 'echo "no test specified"' } },
      LONG_README,
    );
    strictEqual(result.errors.includes("package.json should include a test script"), true);
  });

  test("too few keywords and short descriptions are rejected", () => {
    const fewKeywords = sanityCheckPackageJson({ ...HEALTHY, keywords: ["one"] }, LONG_README);
    strictEqual(fewKeywords.errors.includes("package.json should have at least 7 keywords"), true);
    const shortDescription = sanityCheckPackageJson(
      { ...HEALTHY, description: "short" },
      LONG_README,
    );
    strictEqual(
      shortDescription.errors.includes("package.json should have a short description"),
      true,
    );
  });

  test("short readmes are rejected", () => {
    const result = sanityCheckPackageJson(HEALTHY, "too short");
    strictEqual(
      result.errors.includes("project should contain a README.md (with 800+ chars)"),
      true,
    );
  });
});

describe("bannerComment", () => {
  test("joins name, author and license", () => {
    strictEqual(
      bannerComment({
        name: "demo-lib",
        license: "MIT",
        author: { name: "Tom", email: "tom@example.com", url: "https://tom.bio" },
      }),
      "/**! demo-lib | Tom <tom@example.com> (https://tom.bio) | @license MIT */",
    );
  });

  test("skips missing parts", () => {
    strictEqual(
      bannerComment({ name: "demo-lib", license: "MIT" }),
      "/**! demo-lib | @license MIT */",
    );
    strictEqual(bannerComment({}), "/**!  */");
  });
});

describe("injectBanners", () => {
  const fixtures: Fixture[] = [];
  after(async () => {
    for (const fixture of fixtures) {
      await fixture.remove();
    }
  });

  const pkg: PackageJsonLike & { exports?: unknown; bin?: Record<string, string> } = {
    name: "demo-lib",
    license: "MIT",
    exports: { ".": "./dist/cli/index.js" },
    bin: { "demo-lib": "./dist/bin/demo-lib.js" },
  };

  test("prepends banners after the shebang and is idempotent", async () => {
    const fixture = await createFixture("lib-easy-banner-");
    fixtures.push(fixture);
    await fixture.write("dist/cli/index.js", "export const x = 1;\n");
    await fixture.write(
      "dist/bin/demo-lib.js",
      '#!/usr/bin/env node\nimport { run } from "../cli/index.js";\n',
    );
    const injected = await injectBanners(fixture.root, pkg);
    deepStrictEqual(injected, ["./dist/cli/index.js", "./dist/bin/demo-lib.js"]);
    strictEqual(
      (await readFile(join(fixture.root, "dist/bin/demo-lib.js"), "utf8")).startsWith(
        "#!/usr/bin/env node\n/**! demo-lib | @license MIT */\n",
      ),
      true,
    );
    const again = await injectBanners(fixture.root, pkg);
    deepStrictEqual(again, []);
  });

  test("missing files are skipped", async () => {
    const fixture = await createFixture("lib-easy-banner-");
    fixtures.push(fixture);
    await writeFile(join(fixture.root, "package.json"), "{}\n");
    const injected = await injectBanners(fixture.root, pkg);
    deepStrictEqual(injected, []);
  });
});
