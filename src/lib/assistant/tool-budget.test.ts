import assert from "node:assert/strict";
import test from "node:test";
import { getAllowedAssistantToolCallCount } from "./tool-budget";

test("assistant tool execution remains capped across rounds", () => {
  assert.equal(getAllowedAssistantToolCallCount(12, 0, 8), 4);
  assert.equal(getAllowedAssistantToolCallCount(3, 3, 8), 1);
  assert.equal(getAllowedAssistantToolCallCount(1, 4, 8), 0);
  assert.equal(getAllowedAssistantToolCallCount(5, 0, 2), 2);
});
