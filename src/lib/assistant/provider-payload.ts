import {
  AssistantPrivacyError,
  assertSafeProviderPayload,
  containsPersonalOrSecretInput,
} from "./privacy";
import type {
  AssistantFact,
  AssistantFactQuality,
  AssistantToolName,
  AssistantToolResult,
} from "./types";

const FACT_FIELDS = new Set([
  "id",
  "label",
  "value",
  "source",
  "period",
  "unit",
  "quality",
]);
const RESULT_FIELDS = new Set(["summary", "facts", "details", "warnings"]);
const UNIT_VALUES = new Set([
  "صنف",
  "وحدة",
  "عملة النظام غير محددة",
  "عملة النظام غير محددة/يوم",
  "عملية",
  "مرتجع",
  "%",
  "يوم",
]);
const SAFE_PERIODS = new Set([
  "وقت الاستعلام",
  "آخر 30 يومًا",
  "كامل السجل حتى وقت الاستعلام",
  "تقدير للأيام السبعة التالية",
  "الأيام السبعة التالية",
]);
const QUALITY_VALUES = new Set<AssistantFactQuality>([
  "system",
  "estimate",
  "unreliable",
]);

const FIXED_FACT_LABELS: Partial<
  Record<AssistantToolName, Record<string, string>>
> = {
  get_sales_summary: {
    "sales.count": "عدد عمليات البيع",
    "sales.revenue": "إجمالي المبيعات",
    "sales.discount": "إجمالي الخصومات",
    "sales.tax": "إجمالي الضريبة",
    "returns.count": "عدد المرتجعات المعتمدة",
    "returns.refund": "إجمالي الاستردادات",
    "sales.netAfterReturns": "صافي المبيعات بعد المرتجعات",
    "sales.average": "متوسط البيع",
  },
  get_profit_summary: {
    "profit.revenue": "الإيراد المسجل",
    "profit.returns": "المرتجعات المستردة",
    "profit.cogs": "تكلفة البضاعة المباعة",
    "profit.gross": "إجمالي الربح",
    "profit.expenses": "المصروفات",
    "profit.expensesAllChannels": "مصروفات المتجر المسجلة من جميع القنوات",
    "profit.net": "صافي الربح المحسوب",
    "profit.margin": "هامش الربح المحسوب",
    "profit.missingCostRows": "بنود بتكلفة غير مسجلة أو غير موجبة",
  },
  get_inventory_status: {
    "inventory.totalVariants": "عدد المتغيرات النشطة",
    "inventory.totalItems": "إجمالي الوحدات المتاحة",
    "inventory.lowStock": "أصناف عند حد إعادة الطلب أو دونه",
    "inventory.outOfStock": "أصناف نافدة",
    "inventory.costValue": "قيمة المخزون بالتكلفة المسجلة",
    "inventory.missingCostVariants": "متغيرات بتكلفة غير مسجلة أو غير موجبة",
    "inventory.retailValue": "القيمة النظرية بأسعار البيع",
  },
  get_loyalty_summary: {
    "loyalty.customerCount": "عدد العملاء",
    "loyalty.totalSpent": "إجمالي الإنفاق المسجل",
    "loyalty.visits": "إجمالي الزيارات المسجل",
    "loyalty.points": "إجمالي نقاط الولاء المسجلة",
  },
  get_sales_by_channel: {},
  get_expenses_and_returns: {
    "returns.amount": "الاستردادات المعتمدة",
    "returns.count": "عدد المرتجعات المعتمدة",
  },
  analyze_product_sales: {
    "product.name": "المنتج المحدد في السؤال",
    "product.category": "فئة المنتج المحدد",
    "product.quantity": "صافي الكمية بعد المرتجعات",
    "product.revenue": "صافي قيمة البنود بعد المرتجعات",
    "product.cost": "صافي التكلفة المسجلة",
  },
  forecast_sales: {
    "forecast.historyAverage": "متوسط صافي الإيراد اليومي التاريخي",
    "forecast.projectedDaily": "التقدير اليومي للفترة التالية",
    "forecast.projectedSevenDays": "تقدير مجموع الأيام السبعة التالية",
  },
  simulate_price_change: {
    "simulation.product": "المنتج المحدد في السؤال",
    "simulation.quantity": "الكمية التاريخية المفترضة ثابتة",
    "simulation.revenue": "الإيراد التاريخي المستخدم",
    "simulation.changedRevenue": "الإيراد الافتراضي",
    "simulation.currentProfit": "الربح على التكلفة المسجلة",
    "simulation.changedProfit": "الربح الافتراضي على التكلفة المسجلة",
  },
  suggest_purchase_coverage: {
    "purchase.product": "المنتج المحدد في السؤال",
    "purchase.sold30Days": "صافي الوحدات بعد المرتجعات في فترة الرصد",
    "purchase.stock": "المخزون النشط الحالي",
    "purchase.coverDays": "مدة التغطية المفترضة",
    "purchase.suggested": "كمية تغطية افتراضية",
  },
  get_purchase_summary: {},
};

const DETAIL_FIELDS: Record<AssistantToolName, Set<string> | null> = {
  get_sales_summary: null,
  get_profit_summary: null,
  get_inventory_status: new Set([
    "product",
    "category",
    "size",
    "color",
    "available",
    "reorderAt",
  ]),
  get_top_products: new Set([
    "product",
    "quantity",
    "revenue",
    "grossProfit",
    "profitQuality",
  ]),
  get_sales_by_channel: null,
  get_expenses_and_returns: null,
  get_category_performance: new Set(["category", "quantity", "revenue"]),
  analyze_product_sales: new Set(["product"]),
  forecast_sales: null,
  simulate_price_change: new Set(["product"]),
  suggest_purchase_coverage: new Set(["product"]),
  get_purchase_summary: null,
  get_loyalty_summary: null,
};

const FIXED_FACT_IDS: Partial<
  Record<AssistantToolName, ReadonlySet<string>>
> = {
  get_sales_summary: new Set(Object.keys(FIXED_FACT_LABELS.get_sales_summary ?? {})),
  get_profit_summary: new Set(Object.keys(FIXED_FACT_LABELS.get_profit_summary ?? {})),
  get_inventory_status: new Set(Object.keys(FIXED_FACT_LABELS.get_inventory_status ?? {})),
  get_loyalty_summary: new Set(Object.keys(FIXED_FACT_LABELS.get_loyalty_summary ?? {})),
  get_sales_by_channel: new Set(),
  get_expenses_and_returns: new Set(["returns.amount", "returns.count"]),
  get_category_performance: new Set(),
  analyze_product_sales: new Set(Object.keys(FIXED_FACT_LABELS.analyze_product_sales ?? {})),
  forecast_sales: new Set(Object.keys(FIXED_FACT_LABELS.forecast_sales ?? {})),
  simulate_price_change: new Set(Object.keys(FIXED_FACT_LABELS.simulate_price_change ?? {})),
  suggest_purchase_coverage: new Set(Object.keys(FIXED_FACT_LABELS.suggest_purchase_coverage ?? {})),
  get_purchase_summary: new Set(),
  get_top_products: new Set(),
};

function rejectUnsafeOutput(): never {
  throw new AssistantPrivacyError();
}

function exactKeys(
  value: unknown,
  allowed: ReadonlySet<string>,
  required: readonly string[] = [],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return rejectUnsafeOutput();
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.some((key) => !allowed.has(key)) ||
    required.some((key) => !Object.hasOwn(record, key))
  ) {
    return rejectUnsafeOutput();
  }
  return record;
}

function isAllowedFactId(toolName: AssistantToolName, id: string): boolean {
  if (FIXED_FACT_IDS[toolName]?.has(id)) return true;
  if (toolName === "get_inventory_status") {
    return /^inventory\.category\.\d{1,2}$/.test(id);
  }
  if (toolName === "get_sales_by_channel") {
    return /^channel\.(?:POS|ONLINE)\.(?:revenue|count)$/.test(id);
  }
  if (toolName === "get_expenses_and_returns") {
    return /^expenses\.\d{1,2}$/.test(id);
  }
  if (toolName === "get_purchase_summary") {
    return /^purchases\.\d{1,2}\.(?:amount|count)$/.test(id);
  }
  return false;
}

function projectFactLabel(
  toolName: AssistantToolName,
  id: string,
): string | null {
  const fixed = FIXED_FACT_LABELS[toolName]?.[id];
  if (fixed) return fixed;
  const category = id.match(/^inventory\.category\.(\d{1,2})$/);
  if (category) return `وحدات فئة رقم ${Number(category[1]) + 1}`;
  const expense = id.match(/^expenses\.(\d{1,2})$/);
  if (expense) return `مصروفات تصنيف رقم ${Number(expense[1]) + 1}`;
  const purchase = id.match(/^purchases\.(\d{1,2})\.(amount|count)$/);
  if (purchase) {
    return purchase[2] === "amount"
      ? `قيمة المشتريات حسب الحالة ${Number(purchase[1]) + 1}`
      : `عدد المشتريات حسب الحالة ${Number(purchase[1]) + 1}`;
  }
  const channel = id.match(/^channel\.(POS|ONLINE)\.(revenue|count)$/);
  if (channel) {
    return channel[2] === "revenue"
      ? `مبيعات قناة ${channel[1]}`
      : `عدد عمليات قناة ${channel[1]}`;
  }
  return null;
}

function validatePeriod(period: unknown): string | undefined {
  if (period === undefined) return undefined;
  if (
    typeof period !== "string" ||
    period.length > 64 ||
    containsPersonalOrSecretInput(period)
  ) {
    return rejectUnsafeOutput();
  }
  if (
    /^\d{4}-\d{2}-\d{2} إلى \d{4}-\d{2}-\d{2}$/.test(period) ||
    SAFE_PERIODS.has(period)
  ) {
    return period;
  }
  return rejectUnsafeOutput();
}

function projectFact(
  toolName: AssistantToolName,
  raw: unknown,
): Record<string, unknown> {
  const fact = exactKeys(raw, FACT_FIELDS, ["id", "label", "value", "source"]);
  if (
    typeof fact.id !== "string" ||
    fact.id.length > 100 ||
    !isAllowedFactId(toolName, fact.id) ||
    typeof fact.label !== "string" ||
    fact.label.length > 200 ||
    typeof fact.source !== "string" ||
    fact.source.length > 200 ||
    (fact.unit !== undefined &&
      (typeof fact.unit !== "string" || !UNIT_VALUES.has(fact.unit))) ||
    (fact.quality !== undefined &&
      (typeof fact.quality !== "string" ||
        !QUALITY_VALUES.has(fact.quality as AssistantFactQuality)))
  ) {
    return rejectUnsafeOutput();
  }

  const label = projectFactLabel(toolName, fact.id);
  if (!label) return rejectUnsafeOutput();

  let value: number | string | null;
  if (fact.value === null) {
    value = null;
  } else if (typeof fact.value === "number" && Number.isFinite(fact.value)) {
    value = fact.value;
  } else if (typeof fact.value === "string") {
    if (containsPersonalOrSecretInput(fact.value)) return rejectUnsafeOutput();
    if (
      fact.id === "product.name" ||
      fact.id === "simulation.product" ||
      fact.id === "purchase.product"
    ) {
      value = "المنتج المحدد";
    } else if (fact.id === "product.category") {
      value = "فئة المنتج المحدد";
    } else {
      return rejectUnsafeOutput();
    }
  } else {
    return rejectUnsafeOutput();
  }

  const period = validatePeriod(fact.period);
  const quality = (fact.quality as AssistantFactQuality | undefined) ?? "system";
  return {
    label,
    value,
    ...(fact.unit ? { unit: fact.unit } : {}),
    ...(period ? { period } : {}),
    source: `أداة قراءة بيت ورد: ${toolName}`,
    quality,
  };
}

function safeCatalogText(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 200 ||
    containsPersonalOrSecretInput(value)
  ) {
    return rejectUnsafeOutput();
  }
  return value;
}

function finiteNumber(value: unknown, nullable = false): number | null {
  if (nullable && value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return rejectUnsafeOutput();
  }
  return value;
}

function projectDetails(
  toolName: AssistantToolName,
  raw: unknown,
): Array<Record<string, unknown>> | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > 20 || !DETAIL_FIELDS[toolName]) {
    return rejectUnsafeOutput();
  }

  return raw.map((item, index) => {
    const row = exactKeys(item, DETAIL_FIELDS[toolName]!);
    if (toolName === "get_inventory_status") {
      return {
        product: `منتج ${index + 1}`,
        category: `فئة ${index + 1}`,
        size: `مقاس ${index + 1}`,
        color: `لون ${index + 1}`,
        available: finiteNumber(row.available),
        reorderAt: finiteNumber(row.reorderAt),
      };
    }
    if (toolName === "get_top_products") {
      safeCatalogText(row.product);
      if (
        row.profitQuality !== "system" &&
        row.profitQuality !== "unreliable"
      ) {
        return rejectUnsafeOutput();
      }
      const grossProfit = finiteNumber(row.grossProfit, true);
      if (
        (row.profitQuality === "unreliable" && grossProfit !== null) ||
        (row.profitQuality === "system" && grossProfit === null)
      ) {
        return rejectUnsafeOutput();
      }
      return {
        product: `منتج ${index + 1}`,
        quantity: finiteNumber(row.quantity),
        revenue: finiteNumber(row.revenue),
        grossProfit,
        profitQuality: row.profitQuality,
      };
    }
    if (toolName === "get_category_performance") {
      safeCatalogText(row.category);
      return {
        category: `فئة ${index + 1}`,
        quantity: finiteNumber(row.quantity),
        revenue: finiteNumber(row.revenue),
      };
    }

    safeCatalogText(row.product);
    return { product: `مطابقة ${index + 1}` };
  });
}

const SAFE_TOOL_SUMMARIES: Record<AssistantToolName, string> = {
  get_sales_summary: "ملخص مبيعات مجمع من النظام.",
  get_profit_summary: "ملخص أرباح من تقرير النظام مع حالة جودة التكلفة.",
  get_inventory_status: "ملخص حالة المخزون من النظام.",
  get_top_products: "ترتيب منتجات مجمع من التقرير الحالي.",
  get_sales_by_channel: "مبيعات مجمعة حسب قناة البيع.",
  get_expenses_and_returns: "مصروفات ومرتجعات مجمعة.",
  get_category_performance: "أداء مجمع حسب الفئة.",
  analyze_product_sales: "تحليل مجمع للمنتج المحدد في السؤال.",
  forecast_sales: "تقدير اتجاهي منفصل عن النتائج الفعلية.",
  simulate_price_change: "محاكاة افتراضية لا تغيّر السعر الفعلي.",
  suggest_purchase_coverage: "سيناريو تغطية مخزون غير ملزم.",
  get_purchase_summary: "ملخص مشتريات مجمع حسب الحالة.",
  get_loyalty_summary: "ملخص ولاء مجمع دون سجلات فردية.",
};

export function projectToolResultForProvider(
  toolName: AssistantToolName,
  result: AssistantToolResult,
): Record<string, unknown> {
  const record = exactKeys(result, RESULT_FIELDS, ["summary", "facts"]);
  if (
    typeof record.summary !== "string" ||
    record.summary.length > 1000 ||
    !Array.isArray(record.facts) ||
    record.facts.length > 40 ||
    (record.warnings !== undefined &&
      (!Array.isArray(record.warnings) ||
        record.warnings.length > 20 ||
        record.warnings.some(
          (warning) => typeof warning !== "string" || warning.length > 500,
        )))
  ) {
    return rejectUnsafeOutput();
  }

  const facts = (record.facts as AssistantFact[]).map((fact) =>
    projectFact(toolName, fact),
  );
  const details = projectDetails(toolName, record.details);
  const projected = {
    summary: SAFE_TOOL_SUMMARIES[toolName],
    facts,
    ...(details ? { details } : {}),
  };
  assertSafeProviderPayload(projected);
  return projected;
}
