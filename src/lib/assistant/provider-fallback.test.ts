import assert from "node:assert/strict";
import test from "node:test";
import { GroqRateLimitError } from "./groq-provider";
import { sendGeminiRequest } from "./gemini-provider";
import { requestWithGeminiFallback } from "./provider-fallback";

function rateLimitError(category: "rate_limit" | "quota_exceeded" = "rate_limit") {
  return new GroqRateLimitError({
    category,
    retryAfterSeconds: 12,
    rateLimitHeaders: {},
    classificationAvailable: true,
  });
}

test("Groq rate limits fall back to Gemini and return its provider marker", async () => {
  const originalError = rateLimitError();
  let geminiCalled = false;

  const result = await requestWithGeminiFallback(
    async () => { throw originalError; },
    async () => {
      geminiCalled = true;
      return "Gemini response";
    },
    "initial",
  );

  assert.equal(geminiCalled, true);
  assert.equal(result.provider, "gemini");
  assert.equal(result.completion, "Gemini response");
  if (result.provider === "gemini") {
    assert.equal(result.groqRateLimitError, originalError);
  }
});

test("Groq quota exhaustion also falls back to Gemini", async () => {
  const result = await requestWithGeminiFallback(
    async () => { throw rateLimitError("quota_exceeded"); },
    async () => "Gemini response",
    "initial",
  );
  assert.equal(result.provider, "gemini");
  assert.equal(result.completion, "Gemini response");
});

test("Gemini fallback is skipped when unconfigured or when Groq succeeds", async () => {
  let geminiCalled = false;
  const originalError = rateLimitError("quota_exceeded");

  await assert.rejects(
    () => requestWithGeminiFallback(
      async () => { throw originalError; },
      null,
      "initial",
    ),
    (error: unknown) => error === originalError,
  );

  const result = await requestWithGeminiFallback(
    async () => "Groq response",
    async () => {
      geminiCalled = true;
      return "unexpected Gemini response";
    },
    "initial",
  );

  assert.equal(result.provider, "groq");
  assert.equal(result.completion, "Groq response");
  assert.equal(geminiCalled, false);
});

test("if Gemini fails after a Groq 429, the original Groq 429 remains reportable", async () => {
  const originalError = rateLimitError();
  await assert.rejects(
    () => requestWithGeminiFallback(
      async () => { throw originalError; },
      async () => { throw new Error("GEMINI_UNAVAILABLE"); },
      "initial",
    ),
    (error: unknown) => error === originalError,
  );
});

test("a tool-follow-up Groq 429 can use Gemini with normalized tool history", async () => {
  const tool = {
    type: "function" as const,
    function: {
      name: "get_inventory_status",
      description: "Read inventory status.",
      parameters: {
        $schema: "http://json-schema.org/draft-07/schema#",
        type: "object",
        additionalProperties: false,
        properties: {
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
          productName: { type: "string", minLength: 2, maxLength: 100 },
          limit: { type: "integer", minimum: 1, maximum: 10, default: 5 },
        },
        required: ["productName"],
        anyOf: [{ required: ["channel"] }],
      },
    },
  };
  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: "Use approved tools only." },
    { role: "user", content: "ما المنتجات الأقل من حد إعادة الطلب؟" },
    {
      role: "assistant",
      tool_calls: [{
        id: "call_groq_inventory_1",
        type: "function",
        function: { name: "get_inventory_status", arguments: "{}" },
      }],
    },
    {
      role: "tool",
      tool_call_id: "call_groq_inventory_1",
      name: "get_inventory_status",
      content: JSON.stringify({ summary: "ملخص مخزون", facts: [] }),
    },
  ];
  let outgoingBody: Record<string, unknown> | undefined;
  const fakeFetch: typeof fetch = async (_input, init) => {
    outgoingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      choices: [{ message: { content: "هذه نتائج المخزون." }, finish_reason: "stop" }],
    });
  };
  const groqError = rateLimitError();

  const result = await requestWithGeminiFallback(
    async () => {
      assert.ok(messages.some((message) => message.role === "tool"));
      throw groqError;
    },
    () => sendGeminiRequest(
      { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
      { messages, tools: [tool] },
      fakeFetch,
    ),
    "tools",
  );

  assert.equal(result.provider, "gemini");
  assert.equal(result.completion.content, "هذه نتائج المخزون.");
  assert.equal(result.completion.toolCalls.length, 0);
  assert.deepEqual(outgoingBody?.tools, [{
    type: "function",
    function: {
      name: "get_inventory_status",
      description: "Read inventory status.",
      parameters: {
        type: "object",
        properties: {
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
          productName: { type: "string" },
          limit: { type: "integer" },
        },
        required: ["productName"],
      },
    },
  }]);
  const outgoingMessages = outgoingBody?.messages as Array<Record<string, unknown>>;
  assert.equal(outgoingMessages[2].content, null);
  assert.deepEqual(outgoingMessages[2].tool_calls, [{
    id: "gemini_tool_call_1",
    type: "function",
    function: { name: "get_inventory_status", arguments: "{}" },
  }]);
  assert.deepEqual(outgoingMessages[3], {
    role: "tool",
    tool_call_id: "gemini_tool_call_1",
    name: "get_inventory_status",
    content: JSON.stringify({ summary: "ملخص مخزون", facts: [] }),
  });
});

test("a Gemini fallback logs only its symbolic reason, status, and request phase", async () => {
  const logged: unknown[][] = [];
  const originalConsoleError = console.error;
  console.error = (...args) => {
    logged.push(args);
  };
  const groqError = rateLimitError();
  const sensitiveMarker = "PRIVATE_PROMPT_OR_API_KEY";
  const fakeFetch: typeof fetch = async () =>
    Response.json({
      error: {
        status: "INVALID_ARGUMENT",
        message: sensitiveMarker,
      },
    }, { status: 400 });
  try {
    await assert.rejects(
      () => requestWithGeminiFallback(
        async () => { throw groqError; },
        () => sendGeminiRequest(
          { apiKey: "test-gemini-key", model: "gemini-3.5-flash-lite" },
          { messages: [{ role: "user", content: "سؤال اختباري" }] },
          fakeFetch,
        ),
        "tools",
      ),
      (error: unknown) => error === groqError,
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.deepEqual(logged, [[
    "Assistant Gemini fallback failed",
    { reason: "invalid_argument", status: 400, phase: "tools" },
  ]]);
  assert.equal(JSON.stringify(logged).includes(sensitiveMarker), false);
});
