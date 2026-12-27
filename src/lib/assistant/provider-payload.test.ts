import assert from "node:assert/strict";
import test from "node:test";
import { sendGroqRequest } from "./groq-provider";
import { containsPersonalOrSecretInput } from "./privacy";
import { projectToolResultForProvider } from "./provider-payload";
import type { AssistantToolResult } from "./types";

const config = {
  apiKey: "test-key-not-a-secret",
  model: "openai/gpt-oss-20b",
};

test("internal fact IDs are dropped before the final mocked Groq request", async () => {
  const toolResult: AssistantToolResult = {
    summary: "ملخص مبيعات",
    facts: [{
      id: "sales.count",
      label: "عدد عمليات البيع",
      value: 12,
      source: "Sale.count",
      period: "2026-01-01 إلى 2026-01-31",
    }],
  };
  const projected = projectToolResultForProvider("get_sales_summary", toolResult);
  let outgoingBody = "";
  const fakeFetch: typeof fetch = async (_input, init) => {
    outgoingBody = String(init?.body);
    return Response.json({
      choices: [{ message: { content: "تمت مراجعة الإجماليات." }, finish_reason: "stop" }],
    });
  };

  await sendGroqRequest(config, {
    messages: [
      { role: "system", content: "حلل الإجماليات فقط." },
      {
        role: "assistant",
        tool_calls: [{
          id: "call_provider_generated_1",
          type: "function",
          function: { name: "get_sales_summary", arguments: "{}" },
        }],
      },
      {
        role: "tool",
        tool_call_id: "call_provider_generated_1",
        name: "get_sales_summary",
        content: JSON.stringify(projected),
      },
    ],
  }, fakeFetch);

  assert.match(outgoingBody, /عدد عمليات البيع/);
  assert.doesNotMatch(outgoingBody, /"id":"sales\.count"/);
  assert.doesNotMatch(outgoingBody, /customerName|phone|invoiceNumber|productId/);
  assert.match(outgoingBody, /call_provider_generated_1/);
});

test("provider projection rejects personal fields and unknown tool-result fields", () => {
  const validResult: AssistantToolResult = {
    summary: "ملخص مبيعات",
    facts: [{
      id: "sales.count",
      label: "عدد العمليات",
      value: 3,
      source: "Sale.count",
    }],
  };
  assert.throws(() =>
    projectToolResultForProvider("get_sales_summary", {
      ...validResult,
      facts: [{
        ...validResult.facts[0],
        customerName: "شخص اختباري",
      }],
    } as unknown as AssistantToolResult),
  );
  assert.throws(() =>
    projectToolResultForProvider("get_sales_summary", {
      ...validResult,
      unexpected: "test",
    } as AssistantToolResult),
  );
  assert.throws(() =>
    projectToolResultForProvider("get_top_products", {
      summary: "منتجات",
      facts: [],
      details: [{
        product: "فستان تجريبي",
        quantity: 3,
        revenue: 600,
        grossProfit: 100,
        profitQuality: "system",
        productId: "internal-product-id",
      }],
    }),
  );
  assert.throws(() =>
    projectToolResultForProvider("get_top_products", {
      summary: "منتجات",
      facts: [],
      details: [{
        product: "01012345678",
        quantity: 3,
        revenue: 600,
        grossProfit: null,
        profitQuality: "unreliable",
      }],
    }),
  );
});

test("known PII patterns are detected but ordinary names are not guaranteed detectable", () => {
  assert.equal(containsPersonalOrSecretInput("اتصل بالعميل 01012345678"), true);
  assert.equal(containsPersonalOrSecretInput("محمد"), false);
});
