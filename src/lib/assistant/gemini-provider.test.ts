import assert from "node:assert/strict";
import test from "node:test";
import { GeminiProviderError, sendGeminiRequest } from "./gemini-provider";

test("Gemini uses the shared safe conversation and output limit", async () => {
  let outgoingUrl = "";
  let outgoingBody: Record<string, unknown> | undefined;
  let authorization = "";
  const fakeFetch: typeof fetch = async (input, init) => {
    outgoingUrl = String(input);
    authorization = new Headers(init?.headers).get("authorization") ?? "";
    outgoingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      choices: [{ message: { content: "إجابة اختبارية." }, finish_reason: "stop" }],
    });
  };

  const result = await sendGeminiRequest(
    { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
    { messages: [{ role: "user", content: "سؤال عام" }] },
    fakeFetch,
  );

  assert.equal(
    outgoingUrl,
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  );
  assert.equal(authorization, "Bearer test-gemini-key");
  assert.equal(outgoingBody?.model, "gemini-3.5-flash-lite");
  assert.equal(outgoingBody?.max_tokens, 2048);
  assert.doesNotMatch(JSON.stringify(outgoingBody), /test-gemini-key/);
  assert.equal(result.content, "إجابة اختبارية.");
});

test("Gemini returns function calls using the shared provider contract", async () => {
  const tool = {
    type: "function" as const,
    function: {
      name: "get_sales_summary",
      description: "Read a summary.",
      parameters: { type: "object", properties: {} },
    },
  };
  let outgoingBody: Record<string, unknown> | undefined;
  const fakeFetch: typeof fetch = async (_input, init) => {
    outgoingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      choices: [{
        message: {
          content: null,
          tool_calls: [{
            id: "call_1",
            type: "function",
            function: { name: "get_sales_summary", arguments: "{}" },
          }],
        },
        finish_reason: "tool_calls",
      }],
    });
  };

  const completion = await sendGeminiRequest(
    { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
    { messages: [{ role: "user", content: "ملخص المبيعات" }], tools: [tool] },
    fakeFetch,
  );

  assert.deepEqual(outgoingBody?.tools, [tool]);
  assert.equal(completion.toolCalls[0].name, "get_sales_summary");
  assert.equal(completion.toolCalls[0].arguments, "{}");
});

test("Gemini rejects personal data before making a provider request", async () => {
  let called = false;
  const fakeFetch: typeof fetch = async () => {
    called = true;
    return Response.json({ choices: [] });
  };

  await assert.rejects(() =>
    sendGeminiRequest(
      { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
      { messages: [{ role: "user", content: "رقم الهاتف 01012345678" }] },
      fakeFetch,
    ),
  );
  assert.equal(called, false);
});

test("Gemini rejects tool responses that do not match the declared function", async () => {
  let called = false;
  const fakeFetch: typeof fetch = async () => {
    called = true;
    return Response.json({ choices: [] });
  };
  const messages = [
    { role: "assistant", tool_calls: [{
      id: "call_1",
      type: "function",
      function: { name: "get_inventory_status", arguments: "{}" },
    }] },
    {
      role: "tool",
      tool_call_id: "call_1",
      name: "get_sales_summary",
      content: "{}",
    },
  ];

  await assert.rejects(() =>
    sendGeminiRequest(
      { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
      { messages },
      fakeFetch,
    ),
    (error: unknown) =>
      error instanceof Error && error.message === "GEMINI_INVALID_TOOL_HISTORY",
  );
  assert.equal(called, false);
});

test("Gemini maps only allowlisted structured error fields to symbolic reasons", async () => {
  const cases = [
    {
      body: { error: { status: "INVALID_ARGUMENT", message: "Do not log this text." } },
      expected: "invalid_argument",
    },
    {
      body: { error: { details: [{ reason: "SCHEMA_ERROR" }] } },
      expected: "schema_error",
    },
    {
      body: { error: { reason: "TOOL_CALL_MISMATCH" } },
      expected: "tool_call_mismatch",
    },
    {
      body: { error: { status: "BAD_REQUEST", message: "SCHEMA_ERROR" } },
      expected: "unknown",
    },
  ] as const;

  for (const { body, expected } of cases) {
    const fakeFetch: typeof fetch = async () =>
      Response.json(body, { status: 400 });

    await assert.rejects(
      () => sendGeminiRequest(
        { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
        { messages: [{ role: "user", content: "سؤال اختباري" }] },
        fakeFetch,
      ),
      (error: unknown) => {
        assert.ok(error instanceof GeminiProviderError);
        assert.equal(error.reason, expected);
        assert.equal(error.status, 400);
        return true;
      },
    );
  }
});
