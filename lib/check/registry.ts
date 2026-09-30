import { stubSaysSuccess } from "../util/stub.ts";
import { checkLayout } from "./layout.ts";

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

function stubbedCheck(name: string, description: string): Check {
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

export function allChecks(): Check[] {
  return [
    layoutCheck,
    stubbedCheck("typecheck", "tsc typechecks cli/ and lib/"),
    stubbedCheck("lint", "biome lint and formatting are clean"),
    stubbedCheck("tests", "unit tests pass"),
  ];
}
