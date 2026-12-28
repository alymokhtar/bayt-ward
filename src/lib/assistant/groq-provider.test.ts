import assert from "node:assert/strict";
import test from "node:test";
import { sendGroqRequest } from "./groq-provider";

test("the final Groq request body is screened and only supplied tools are sent", async () => {
  let outgoingBody: Record<string, unknown> | undefined;
  const fakeFetch: typeof fetch = async (_input, init) => {
    outgoingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      choices: [{ message: { content: "Found general fashion sources." }, finish_reason: "stop" }],
    });
  };
  const config = {
    apiKey: "test-key-not-a-secret",
    model: "openai/gpt-oss-20b",
  };

  const tool = {
    type: "function" as const,
    function: {
      name: "get_sales_summary",
      description: "Read a sales summary.",
      parameters: { type: "object", properties: {} },
    },
  };
  await sendGroqRequest(config, {
    tools: [tool],
    messages: [
      { role: "system", content: "Read business data only using approved tools." },
      { role: "user", content: "ما إجمالي المبيعات؟" },
    ],
  }, fakeFetch);

  assert.ok(outgoingBody);
  const serialized = JSON.stringify(outgoingBody);
  assert.match(serialized, /ما إجمالي المبيعات/);
  assert.doesNotMatch(serialized, /customerName|phone|invoiceNumber|code_interpreter/);
  assert.doesNotMatch(serialized, /test-key-not-a-secret|productId|customerId/);
  assert.deepEqual(outgoingBody.tools, [tool]);
  assert.doesNotMatch(serialized, /browser_search|browser_open/);
  assert.equal(outgoingBody.model, "openai/gpt-oss-20b");
});

test("ordinary Groq requests do not receive a browser search tool", async () => {
  let outgoingBody: Record<string, unknown> | undefined;
  const fakeFetch: typeof fetch = async (_input, init) => {
    outgoingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      choices: [{ message: { content: "إجابة عامة." }, finish_reason: "stop" }],
    });
  };

  await sendGroqRequest(
    { apiKey: "test-key-not-a-secret", model: "openai/gpt-oss-20b" },
    { messages: [{ role: "user", content: "اذكر أفكارًا تسويقية" }] },
    fakeFetch,
  );

  assert.ok(outgoingBody);
  assert.equal(outgoingBody.tools, undefined);
  assert.equal(outgoingBody.tool_choice, undefined);
});

test("a sensitive value is rejected before the mocked provider fetch runs", async () => {
  let called = false;
  const fakeFetch: typeof fetch = async () => {
    called = true;
    return Response.json({ choices: [] });
  };

  await assert.rejects(() =>
    sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      {
        messages: [{ role: "user", content: "customer phone 01012345678" }],
      },
      fakeFetch,
    ),
  );
  assert.equal(called, false);
});

test("a temporary provider rate limit retries once when Retry-After is short", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    if (fetchCount === 2) {
      return Response.json(
        { choices: [{ message: { content: "تم التحليل." }, finish_reason: "stop" }] },
      );
    }
    return Response.json(
      { error: { message: "Rate limit reached for requests per minute", type: "requests" } },
      {
        status: 429,
        headers: {
          "Retry-After": "1",
          "x-ratelimit-remaining-tokens": "0",
        },
      },
    );
  };

  const result = await sendGroqRequest(
    { apiKey: "test-key", model: "openai/gpt-oss-20b" },
    { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
    fakeFetch,
  );
  assert.equal(result.content, "تم التحليل.");
  assert.equal(fetchCount, 2);
});

test("quota exhaustion is classified and never retried, even with a short Retry-After", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    return Response.json(
      { error: { message: "Daily token quota exceeded", type: "tokens", code: "quota_exceeded" } },
      {
        status: 429,
        headers: {
          "Retry-After": "1",
          "x-ratelimit-reset-tokens": "24h",
        },
      },
    );
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
      fakeFetch,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "GROQ_RATE_LIMITED");
      assert.equal("category" in error && error.category, "quota_exceeded");
      assert.equal("retryAfterSeconds" in error && error.retryAfterSeconds, 1);
      assert.equal(
        "rateLimitHeaders" in error &&
          (error.rateLimitHeaders as Record<string, string>)["x-ratelimit-reset-tokens"],
        "24h",
      );
      return true;
    },
  );
  assert.equal(fetchCount, 1);
});

test("a temporary rate limit with a long Retry-After is not retried", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    return Response.json(
      { error: { message: "Rate limit reached for requests per minute", type: "requests" } },
      { status: 429, headers: { "Retry-After": "30" } },
    );
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
      fakeFetch,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal("category" in error && error.category, "rate_limit");
      assert.equal("retryAfterSeconds" in error && error.retryAfterSeconds, 30);
      return true;
    },
  );
  assert.equal(fetchCount, 1);
});

test("a rate limit without Retry-After is not retried", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    return Response.json(
      { error: { message: "Rate limit reached for tokens per minute", type: "tokens" } },
      { status: 429 },
    );
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
      fakeFetch,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal("category" in error && error.category, "rate_limit");
      assert.equal("retryAfterSeconds" in error && error.retryAfterSeconds, null);
      return true;
    },
  );
  assert.equal(fetchCount, 1);
});

test("the single retry is not followed by another retry", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    return Response.json(
      { error: { message: "Rate limit reached for requests per minute" } },
      { status: 429, headers: { "Retry-After": "0" } },
    );
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
      fakeFetch,
    ),
    { message: "GROQ_RATE_LIMITED" },
  );
  assert.equal(fetchCount, 2);
});

test("provider outages are surfaced without retrying", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    return new Response(null, { status: 503 });
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
      fakeFetch,
    ),
    { message: "GROQ_UNAVAILABLE" },
  );
  assert.equal(fetchCount, 1);
});

test("provider timeouts abort the request and do not retry", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async (_input, init) => {
    fetchCount += 1;
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    });
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      {
        messages: [{ role: "user", content: "حلل اتجاه المبيعات" }],
        timeoutMs: 10,
      },
      fakeFetch,
    ),
    { message: "GROQ_TIMEOUT" },
  );
  assert.equal(fetchCount, 1);
});
