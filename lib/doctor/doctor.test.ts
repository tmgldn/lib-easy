import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { describe, test } from "node:test";
import { createFixture, type Fixture } from "../fixture/fixture.ts";
import { installHooks } from "../git/hooks.ts";
import { initProject, libEasyRoot, linkSelfInto } from "../init/init.ts";
import { capture } from "../util/spawn.ts";
import { type DoctorFinding, diagnose } from "./doctor.ts";

const GIT_ENV = {
  GIT_AUTHOR_NAME: "tester",
  GIT_AUTHOR_EMAIL: "tester@example.com",
  GIT_COMMITTER_NAME: "tester",
  GIT_COMMITTER_EMAIL: "tester@example.com",
};

async function healthyFixture(): Promise<Fixture> {
  const fixture = await createFixture("lib-easy-doctor-");
  await linkSelfInto(fixture.root);
  await initProject(fixture.root, { name: "demo-lib", libEasyVersion: "0.0.1" });
  await fixture.write(
    "package.json",
    `${JSON.stringify(
      {
        name: "demo-lib",
        version: "0.1.0",
        type: "module",
        scripts: {
          "check-build": "node dist/bin/demo-lib.js --help",
        },
      },
      null,
      2,
    )}\n`,
  );
  capture("git", ["init", "--initial-branch=main"], {
    cwd: fixture.root,
    env: { ...process.env, ...GIT_ENV },
  });
  await installHooks(fixture.root);
  return fixture;
}

async function failing(findings: DoctorFinding[], name: string): Promise<DoctorFinding> {
  const finding = findings.find((candidate) => candidate.name === name);
  if (finding === undefined) {
    throw new Error(`finding "${name}" not reported`);
  }
  return finding;
}

describe("diagnose", () => {
  test("healthy project passes", async () => {
    const fixture = await healthyFixture();
    try {
      const findings = await diagnose(fixture.root);
      deepStrictEqual(
        findings.filter((finding) => finding.ok).length,
        findings.length,
        findings.map((finding) => finding.message).join("; "),
      );
    } finally {
      await fixture.remove();
    }
  });

  test("the exit 1 tripwire fails doctor", async () => {
    const fixture = await healthyFixture();
    try {
      await fixture.write(
        "package.json",
        `${JSON.stringify(
          {
            name: "demo-lib",
            version: "0.1.0",
            type: "module",
            scripts: { "check-build": "exit 1" },
          },
          null,
          2,
        )}\n`,
      );
      const findings = await diagnose(fixture.root);
      const finding = await failing(findings, "check-build");
      strictEqual(finding.ok, false);
      strictEqual(finding.message.includes("tripwire"), true);
    } finally {
      await fixture.remove();
    }
  });

  test("fixing check-build makes doctor pass", async () => {
    const fixture = await healthyFixture();
    try {
      const findings = await diagnose(fixture.root);
      strictEqual((await failing(findings, "check-build")).ok, true);
    } finally {
      await fixture.remove();
    }
  });

  test("biome.json without the extends fails", async () => {
    const fixture = await healthyFixture();
    try {
      await fixture.write("biome.json", '{\n  "$schema": "x"\n}\n');
      const findings = await diagnose(fixture.root);
      strictEqual((await failing(findings, "biome extends")).ok, false);
    } finally {
      await fixture.remove();
    }
  });

  test("tsconfig.json without the extends fails", async () => {
    const fixture = await healthyFixture();
    try {
      await fixture.write("tsconfig.json", "{}\n");
      const findings = await diagnose(fixture.root);
      strictEqual((await failing(findings, "tsconfig extends")).ok, false);
    } finally {
      await fixture.remove();
    }
  });

  test("missing hooks fail doctor", async () => {
    const fixture = await healthyFixture();
    try {
      const { rm } = await import("node:fs/promises");
      await rm(fixture.path(".lib-easy"), { recursive: true, force: true });
      const findings = await diagnose(fixture.root);
      strictEqual((await failing(findings, "git hooks")).ok, false);
    } finally {
      await fixture.remove();
    }
  });
});

describe("dogfood", () => {
  test("lib-easy itself passes doctor", async () => {
    const findings = await diagnose(libEasyRoot());
    const failed = findings.filter((finding) => !finding.ok);
    deepStrictEqual(failed, [], findings.map((finding) => finding.message).join("; "));
  });
});
