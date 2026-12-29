import assert from "node:assert/strict";
import test from "node:test";
import {
  buildIntentSystemPrompt,
  requiresInventoryInsights,
  requiresStoreVariantInsights,
  routeAssistantIntent,
} from "./intent-router";

test("routes store, web research, and general questions deterministically", () => {
  assert.equal(routeAssistantIntent("ما مبيعات اليوم؟"), "store_data");
  assert.equal(routeAssistantIntent("ما المنتجات الأقل من حد إعادة الطلب؟"), "store_data");
  assert.equal(routeAssistantIntent("قارن المبيعات الشهرية"), "store_data");
  assert.equal(routeAssistantIntent("ابحث في الإنترنت عن أسعار السوق"), "web_research");
  assert.equal(routeAssistantIntent("ما المنافسين الرئيسيين؟"), "web_research");
  assert.equal(routeAssistantIntent("اكتب منشور إنستغرام تسويقي"), "general");
  assert.equal(routeAssistantIntent("ترجم هذه العبارة إلى الإنجليزية"), "general");
});

test("routes deep inventory questions to store data and enables inventory insights", () => {
  const question = "ما الألوان والمقاسات الأسرع حركة والأصناف الراكدة وأيام التغطية؟";
  assert.equal(routeAssistantIntent(question), "store_data");
  assert.equal(requiresInventoryInsights(question), true);
  assert.equal(requiresInventoryInsights("اكتب منشورًا تسويقيًا"), false);
});

test("routes color and sales questions with store context to inventory insights", () => {
  const question = "أي ألوان الطرح تتحرك أسرع في آخر 30 يوم؟";
  assert.equal(routeAssistantIntent(question), "store_data");
  assert.equal(requiresStoreVariantInsights(question), true);
  assert.equal(requiresStoreVariantInsights("ما المقاسات المتاحة؟"), false);
});

test("mode prompts enforce internal-name privacy and web-source grounding", () => {
  const storePrompt = buildIntentSystemPrompt("store_data");
  const webPrompt = buildIntentSystemPrompt("web_research");
  const generalPrompt = buildIntentSystemPrompt("general");

  assert.match(storePrompt, /prisma\/schema\.prisma/);
  assert.match(storePrompt, /لا تذكر أسماء ملفات/);
  assert.match(webPrompt, /مقتطفات وروابط البحث المرفقة فقط/);
  assert.doesNotMatch(webPrompt, /لا أستطيع البحث/);
  assert.match(generalPrompt, /هوية بيت ورد عامة فقط/);
  assert.doesNotMatch(generalPrompt, /get_sales_summary|calculateSalesReportMetrics/);
});
