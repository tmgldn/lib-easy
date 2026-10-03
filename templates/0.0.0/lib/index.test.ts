import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { greet } from "./index.ts";

test("greet", () => {
  strictEqual(greet("world"), "hello, world");
});
