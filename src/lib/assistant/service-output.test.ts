import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeFinalStoreFacts,
  normalizeFinalStoreTables,
  normalizeFinalStoreText,
} from "./output-normalizer";

test("store-data output normalizes internal tool and function names", () => {
  const answer = normalizeFinalStoreText(
    "البيانات المستخرجة من get_sales_summary بواسطة calculateSalesReportMetrics موجودة في prisma/schema.prisma.",
  );
  assert.doesNotMatch(answer, /get_sales_summary|calculateSalesReportMetrics|prisma\/schema\.prisma/);
  assert.match(answer, /ملخص المبيعات في النظام/);
  assert.match(answer, /حساب مؤشرات تقرير المبيعات/);
  assert.match(answer, /مخطط قاعدة البيانات الداخلي/);

  const facts = normalizeFinalStoreFacts([{
    id: "fact-1",
    label: "نتيجة get_sales_summary",
    value: "تقارير calculateSalesReportMetrics",
    source: "get_sales_summary",
  }]);
  assert.equal(facts[0].label, "نتيجة ملخص المبيعات في النظام");
  assert.equal(facts[0].value, "تقارير حساب مؤشرات تقرير المبيعات");
  assert.equal(facts[0].source, "get_sales_summary");

  const tables = normalizeFinalStoreTables([{
    title: "get_sales_summary",
    rows: [{ "calculateSalesReportMetrics": "prisma/schema.prisma" }],
  }]);
  assert.equal(tables[0].title, "ملخص المبيعات في النظام");
  assert.deepEqual(tables[0].rows[0], {
    "حساب مؤشرات تقرير المبيعات": "مخطط قاعدة البيانات الداخلي",
  });
});

test("store-data output normalizes inventory insight internal names", () => {
  const answer = normalizeFinalStoreText(
    "getInventoryVariantInsights وcalculateInventoryVariantInsight وinventory-insights.ts",
  );
  assert.doesNotMatch(answer, /getInventoryVariantInsights|calculateInventoryVariantInsight|inventory-insights\.ts/);
  assert.match(answer, /قراءة حركة المخزون/);
  assert.match(answer, /تحليل متغير المخزون/);
  assert.match(answer, /تحليل حركة المخزون/);
});

test("store-data output normalizes inventory status values", () => {
  const answer = normalizeFinalStoreText(
    "بطيء_أو_راكدة | قارب_على_النفاد | سريع_الحركة | غير_متاح",
  );
  assert.equal(answer, "بطيء أو راكد | قارب على النفاد | سريع الحركة | غير متاح");
});
