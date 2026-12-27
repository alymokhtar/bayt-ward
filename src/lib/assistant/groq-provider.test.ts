import assert from "node:assert/strict";
import test from "node:test";
import { sendGroqRequest } from "./groq-provider";

test("the final Groq request body is screened and browser search receives only its isolated query", async () => {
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

  await sendGroqRequest(config, {
    browserSearch: true,
    messages: [
      { role: "system", content: "Search general public information only." },
      { role: "user", content: "Latest fashion trends in Egypt" },
    ],
  }, fakeFetch);

  assert.ok(outgoingBody);
  const serialized = JSON.stringify(outgoingBody);
  assert.match(serialized, /Latest fashion trends in Egypt/);
  assert.doesNotMatch(serialized, /customerName|phone|invoiceNumber|code_interpreter/);
  assert.doesNotMatch(serialized, /test-key-not-a-secret|productId|customerId/);
  assert.deepEqual(outgoingBody.tools, [{ type: "browser_search" }]);
  assert.equal(outgoingBody.model, "openai/gpt-oss-20b");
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

test("a provider 429 is surfaced without retrying", async () => {
  let fetchCount = 0;
  const fakeFetch: typeof fetch = async () => {
    fetchCount += 1;
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": "30" },
    });
  };

  await assert.rejects(
    () => sendGroqRequest(
      { apiKey: "test-key", model: "openai/gpt-oss-20b" },
      { messages: [{ role: "user", content: "حلل اتجاه المبيعات" }] },
      fakeFetch,
    ),
    { message: "GROQ_RATE_LIMITED" },
  );
  assert.equal(fetchCount, 1);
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
