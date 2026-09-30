import { stubSaysSuccess } from "../util/stub.ts";
import { checkLayout } from "./layout.ts";
import { lint } from "./lint.ts";
import { tests } from "./tests.ts";
import { typecheck } from "./typecheck.ts";

export interface CheckContext {
  /** Absolute path of the project root being checked. */
  root: string;
}

/**
 * A single named check inside `lib-easy check`. `run` throws on failure;
 * a `stubbed` check always succeeds and prints its stub message.
 */
export interface Check {
  name: string;
  description: string;
  stubbed: boolean;
  run: (ctx: CheckContext) => Promise<void>;
}

/** A check that is not built yet: it prints "stub says success" and passes. */
export function stubbedCheck(name: string, description: string): Check {
  return {
    name,
    description,
    stubbed: true,
    run: (_ctx: CheckContext) => {
      stubSaysSuccess(name);
      return Promise.resolve();
    },
  };
}

const layoutCheck: Check = {
  name: "layout",
  description: "repository layout matches the lib-easy conventions",
  stubbed: false,
  run: async (ctx: CheckContext) => {
    const problems = await checkLayout(ctx.root);
    if (problems.length > 0) {
      throw new Error(problems.join("\n"));
    }
  },
};

const typecheckCheck: Check = {
  name: "typecheck",
  description: "tsc typechecks cli/ and lib/",
  stubbed: false,
  run: typecheck,
};

const lintCheck: Check = {
  name: "lint",
  description: "biome lint and formatting are clean",
  stubbed: false,
  run: lint,
};

const testsCheck: Check = {
  name: "tests",
  description: "unit tests pass",
  stubbed: false,
  run: tests,
};

export function allChecks(): Check[] {
  return [layoutCheck, typecheckCheck, lintCheck, testsCheck];
}
