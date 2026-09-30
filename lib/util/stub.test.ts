import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { stubMessage } from "./stub.ts";

test("stub message names the check and says success", () => {
  strictEqual(stubMessage("layout"), "layout: stub says success");
});
