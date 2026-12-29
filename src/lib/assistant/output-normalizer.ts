import type { AssistantFact, AssistantTable } from "./types";

const INTERNAL_NAME_REPLACEMENTS: ReadonlyArray<[RegExp, string]> = [
  [/\bget_sales_summary\b/giu, "ملخص المبيعات في النظام"],
  [/\bcalculateSalesReportMetrics\b/giu, "حساب مؤشرات تقرير المبيعات"],
  [/\bprisma\/schema\.prisma\b/giu, "مخطط قاعدة البيانات الداخلي"],
  [/\binventory-insights\.ts\b/giu, "تحليل حركة المخزون"],
  [/\bgetInventoryVariantInsights\b/giu, "قراءة حركة المخزون"],
  [/\bcalculateInventoryVariantInsight\b/giu, "تحليل متغير المخزون"],
  [/\bbuildInventoryInsightsContext\b/giu, "تنظيم ملخص حركة المخزون"],
  [/بطيء_أو_راكدة/gu, "بطيء أو راكد"],
  [/قارب_على_النفاد/gu, "قارب على النفاد"],
  [/سريع_الحركة/gu, "سريع الحركة"],
  [/غير_متاح/gu, "غير متاح"],
];

export function normalizeFinalStoreText(value: string): string {
  let normalized = value;
  for (const [pattern, replacement] of INTERNAL_NAME_REPLACEMENTS) {
    normalized = normalized.replace(pattern, replacement);
  }
  return normalized;
}

export function normalizeFinalStoreFacts(facts: AssistantFact[]): AssistantFact[] {
  return facts.map((fact) => ({
    ...fact,
    label: normalizeFinalStoreText(fact.label),
    value: typeof fact.value === "string"
      ? normalizeFinalStoreText(fact.value)
      : fact.value,
  }));
}

export function normalizeFinalStoreTables(tables: AssistantTable[]): AssistantTable[] {
  return tables.map((table) => ({
    ...table,
    title: normalizeFinalStoreText(table.title),
    rows: table.rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [
          normalizeFinalStoreText(key),
          typeof value === "string" ? normalizeFinalStoreText(value) : value,
        ]),
      ),
    ),
  }));
}
