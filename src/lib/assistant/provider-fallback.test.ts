import assert from "node:assert/strict";
import test from "node:test";
import { GroqRateLimitError } from "./groq-provider";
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
    ),
    (error: unknown) => error === originalError,
  );

  const result = await requestWithGeminiFallback(
    async () => "Groq response",
    async () => {
      geminiCalled = true;
      return "unexpected Gemini response";
    },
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
    ),
    (error: unknown) => error === originalError,
  );
});
