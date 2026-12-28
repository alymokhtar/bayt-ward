import assert from "node:assert/strict";
import test from "node:test";
import { selectRecentAssistantMessages } from "./conversation-context";
import type { AssistantMessage } from "./types";

test("provider conversation context keeps at most ten recent messages and the current user turn", () => {
  const messages: AssistantMessage[] = Array.from({ length: 14 }, (_, index) => ({
    role: index % 2 === 0 ? "user" : "assistant",
    content: `message-${index}`,
  }));
  messages.push({ role: "user", content: "current question" });

  const selected = selectRecentAssistantMessages(messages);
  assert.equal(selected.length, 9);
  assert.equal(selected[0].content, "message-6");
  assert.equal(selected[selected.length - 1].content, "current question");
});

test("provider conversation context obeys its character cap without dropping the latest question", () => {
  const messages: AssistantMessage[] = [
    { role: "user", content: "older question".padEnd(7000, "x") },
    { role: "assistant", content: "older answer".padEnd(7000, "x") },
    { role: "user", content: "current question" },
  ];

  const selected = selectRecentAssistantMessages(messages);
  assert.deepEqual(selected.map((message) => message.content), ["current question"]);
});
