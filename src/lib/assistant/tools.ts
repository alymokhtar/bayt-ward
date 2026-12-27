import "server-only";

import { requireAssistantAdmin } from "./access";
import {
  getBusinessDayBoundsFromDateKeys,
  getEgyptBusinessDateKey,
  getReportPeriodRange,
  isValidDateKey,
  normalizeBusinessDateRange,
} from "@/lib/business-day";
import {
  getCachedProfitReport,
  getCachedTopProducts,
} from "@/lib/cached-queries";
import { calculateSalesReportMetrics } from "@/lib/report-math";
import {
  buildCompleteDailySeries,
  calculateSalesForecast,
  simulateStableVolumePriceChange,
} from "./analytics";
import { canReportProfit, getCostQuality } from "./cost-quality";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import type {
  AssistantFact,
  AssistantFactQuality,
  AssistantToolName,
  AssistantToolResult,
} from "./types";

const dateKey = z.string().refine(isValidDateKey, "تاريخ غير صالح");
const COMPLETED_SALE_STATUSES: Prisma.SaleWhereInput["status"] = {
  in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"],
};
const rangeInput = z.object({
  from: dateKey.optional(),
  to: dateKey.optional(),
}).strict();
const channel = z.enum(["ALL", "POS", "ONLINE"]).default("ALL");
const rangedChannelInput = rangeInput.extend({ channel }).strict();
const productNameInput = rangedChannelInput.extend({
  productName: z.string().trim().min(2).max(100),
}).strict();
const topProductsInput = rangedChannelInput.extend({
  limit: z.number().int().min(1).max(10).default(5),
}).strict();
const simulationInput = productNameInput.extend({
  priceChangePercent: z.number().min(-80).max(100),
}).strict();
const purchaseSuggestionInput = rangedChannelInput.extend({
  productName: z.string().trim().min(2).max(100),
  coverDays: z.number().int().min(7).max(90).default(30),
}).strict();
const forecastInput = rangedChannelInput.extend({
  days: z.number().int().min(14).max(90).default(30),
}).strict();

type DateRange = { from: string; to: string; start: Date; end: Date };

function resolveRange(input: z.infer<typeof rangeInput>): DateRange {
  const defaults = getReportPeriodRange("month");
  const normalized = normalizeBusinessDateRange(input.from, input.to);
  const from = normalized.from ?? defaults.from;
  const to = normalized.to ?? getEgyptBusinessDateKey();
  const days =
    Math.floor(
      (Date.parse(`${to}T00:00:00.000Z`) -
        Date.parse(`${from}T00:00:00.000Z`)) /
        86_400_000,
    ) + 1;

  if (from > to || days > 366) {
    throw new Error("INVALID_ASSISTANT_DATE_RANGE");
  }

  const { start, end } = getBusinessDayBoundsFromDateKeys(from, to);
  return { from, to, start, end };
}

function periodText(range: Pick<DateRange, "from" | "to">): string {
  return `${range.from} إلى ${range.to}`;
}

function rangeDurationDays(range: Pick<DateRange, "from" | "to">): number {
  return Math.floor(
    (Date.parse(`${range.to}T00:00:00.000Z`) -
      Date.parse(`${range.from}T00:00:00.000Z`)) /
      86_400_000,
  ) + 1;
}

function fact(
  id: string,
  label: string,
  value: number | string | null,
  source: string,
  period?: string,
  unit?: string,
  quality: AssistantFactQuality = "system",
): AssistantFact {
  return {
    id,
    label,
    value,
    source,
    ...(period ? { period } : {}),
    ...(unit ? { unit } : {}),
    quality,
  };
}

function asNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toolResult(
  summary: string,
  facts: AssistantFact[],
  options: Pick<AssistantToolResult, "details" | "warnings"> = {},
): AssistantToolResult {
  return {
    summary,
    facts,
    ...(options.details ? { details: options.details } : {}),
    ...(options.warnings?.length ? { warnings: options.warnings } : {}),
  };
}

const commonRangeProperties = {
  from: { type: "string", description: "تاريخ البداية بصيغة YYYY-MM-DD" },
  to: { type: "string", description: "تاريخ النهاية بصيغة YYYY-MM-DD" },
};
const commonRangeRequired: string[] = [];

export const ASSISTANT_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "get_sales_summary",
      description: "إجماليات المبيعات والمرتجعات لفترة محددة، دون فواتير أو أسماء أشخاص.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { ...commonRangeProperties, channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] } },
        required: commonRangeRequired,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_profit_summary",
      description: "ملخص الأرباح المعتمد في تقارير النظام مع تحذير جودة التكلفة.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: { ...commonRangeProperties, channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] } },
        required: commonRangeRequired,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_inventory_status",
      description: "كميات وقيم المخزون والأصناف تحت حد إعادة الطلب حسب سجل النظام.",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "get_top_products",
      description: "الأصناف الأعلى مبيعًا في فترة وقناة محددتين.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
          limit: { type: "integer", minimum: 1, maximum: 10 },
        },
        required: commonRangeRequired,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_sales_by_channel",
      description: "مقارنة إجماليات وقيم المبيعات حسب قناة POS أو ONLINE لفترة.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
        },
        required: commonRangeRequired,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_expenses_and_returns",
      description: "ملخص المصروفات حسب التصنيف والمرتجعات المعتمدة لفترة دون سجلات فردية.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
        },
        required: commonRangeRequired,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_category_performance",
      description: "ملخص الكميات والإيرادات حسب التصنيف لفترة.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
        },
        required: commonRangeRequired,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "analyze_product_sales",
      description: "تحليل إجمالي مبيعات صنف بالاسم التجاري فقط، دون SKU أو معرف أو معاملة فردية.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
          productName: { type: "string", minLength: 2, maxLength: 100 },
        },
        required: ["productName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "forecast_sales",
      description: "تقدير اتجاه إجمالي المبيعات للأيام السبعة القادمة من سلسلة الأيام السابقة.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
          days: { type: "integer", minimum: 14, maximum: 90, default: 30 },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "simulate_price_change",
      description: "محاكاة تغيير سعر صنف مع افتراض ثبات الكمية المباعة، دون تعديل السعر الفعلي.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          productName: { type: "string", minLength: 2, maxLength: 100 },
          priceChangePercent: { type: "number", minimum: -80, maximum: 100 },
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
        },
        required: ["productName", "priceChangePercent"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "suggest_purchase_coverage",
      description: "محاكاة كمية تغطية مخزون من معدل البيع المسجل؛ ليست أمر شراء أو توقع توريد.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          productName: { type: "string", minLength: 2, maxLength: 100 },
          coverDays: { type: "integer", minimum: 7, maximum: 90, default: 30 },
          ...commonRangeProperties,
          channel: { type: "string", enum: ["ALL", "POS", "ONLINE"] },
        },
        required: ["productName"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_purchase_summary",
      description: "إجماليات المشتريات حسب الحالة ضمن فترة دون بيانات المورد أو الفاتورة.",
      parameters: { type: "object", additionalProperties: false, properties: commonRangeProperties, required: commonRangeRequired },
    },
  },
  {
    type: "function",
    function: {
      name: "get_loyalty_summary",
      description: "إحصاءات مجمعة ومجهولة عن برنامج الولاء، دون بيانات تعريف العملاء.",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
    },
  },
] as const;

function toolInputSchema(name: AssistantToolName) {
  switch (name) {
    case "get_sales_summary":
    case "get_profit_summary":
      return rangedChannelInput;
    case "get_inventory_status":
    case "get_loyalty_summary":
      return z.object({}).strict();
    case "get_top_products":
      return topProductsInput;
    case "get_sales_by_channel":
    case "get_expenses_and_returns":
    case "get_category_performance":
      return rangedChannelInput;
    case "get_purchase_summary":
      return rangeInput;
    case "analyze_product_sales":
      return productNameInput;
    case "forecast_sales":
      return forecastInput;
    case "simulate_price_change":
      return simulationInput;
    case "suggest_purchase_coverage":
      return purchaseSuggestionInput;
  }
}

async function findProductByName(name: string) {
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      OR: [
        { name: { contains: name, mode: "insensitive" } },
        { nameAr: { contains: name, mode: "insensitive" } },
      ],
    },
    take: 6,
    select: {
      id: true,
      name: true,
      nameAr: true,
      category: { select: { name: true, nameAr: true } },
    },
  });

  if (products.length !== 1) {
    return {
      product: null,
      candidates: products.slice(0, 5).map((product) => product.nameAr || product.name),
    };
  }

  return { product: products[0], candidates: [] as string[] };
}

async function getNetProductTotals(
  productId: string,
  range: DateRange,
  selectedChannel: "ALL" | "POS" | "ONLINE" = "ALL",
) {
  const rows = await prisma.$queryRaw<Array<{
    quantity: number | null;
    revenue: number | null;
    cost: number | null;
    saleRows: number;
    returnRows: number;
    missingCostRows: number;
  }>>`
    WITH sale_totals AS (
      SELECT
        SUM(si.quantity)::int AS quantity,
        SUM(si."totalPrice")::float AS revenue,
        SUM(si.quantity * si."costPrice")::float AS cost,
        COUNT(*)::int AS "saleRows",
        COUNT(*) FILTER (WHERE si."costPrice" <= 0)::int AS "missingCostRows"
      FROM "SaleItem" si
      INNER JOIN "Sale" s ON s.id = si."saleId"
      INNER JOIN "ProductVariant" pv ON pv.id = si."variantId"
      WHERE pv."productId" = ${productId}
        AND s.status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND s."createdAt" >= ${range.start} AND s."createdAt" < ${range.end}
        AND (${selectedChannel === "ALL"} OR s.channel::text = ${selectedChannel})
    ),
    return_totals AS (
      SELECT
        SUM(ri.quantity)::int AS quantity,
        SUM(ri."totalPrice")::float AS revenue,
        SUM(ri.quantity * ri."costPrice")::float AS cost,
        COUNT(*)::int AS "returnRows",
        COUNT(*) FILTER (WHERE ri."costPrice" <= 0)::int AS "missingCostRows"
      FROM "ReturnItem" ri
      INNER JOIN "Return" r ON r.id = ri."returnId"
      INNER JOIN "Sale" s ON s.id = r."saleId"
      INNER JOIN "ProductVariant" pv ON pv.id = ri."variantId"
      WHERE pv."productId" = ${productId}
        AND r.status = 'APPROVED'
        AND r."createdAt" >= ${range.start} AND r."createdAt" < ${range.end}
        AND (${selectedChannel === "ALL"} OR s.channel::text = ${selectedChannel})
    )
    SELECT
      COALESCE(s.quantity, 0) - COALESCE(r.quantity, 0) AS quantity,
      COALESCE(s.revenue, 0) - COALESCE(r.revenue, 0) AS revenue,
      CASE
        WHEN COALESCE(s."missingCostRows", 0) + COALESCE(r."missingCostRows", 0) > 0 THEN NULL
        ELSE COALESCE(s.cost, 0) - COALESCE(r.cost, 0)
      END AS cost,
      COALESCE(s."saleRows", 0)::int AS "saleRows",
      COALESCE(r."returnRows", 0)::int AS "returnRows",
      (COALESCE(s."missingCostRows", 0) + COALESCE(r."missingCostRows", 0))::int AS "missingCostRows"
    FROM sale_totals s CROSS JOIN return_totals r
  `;
  return rows[0] ?? null;
}

async function executeTool(name: AssistantToolName, rawInput: unknown): Promise<AssistantToolResult> {
  const input = toolInputSchema(name).parse(rawInput);

  if (name === "get_inventory_status") {
    const [summaryRows, lowStockItems, categoryRows] = await Promise.all([
      prisma.$queryRaw<Array<{
        totalVariants: number;
        totalItems: number;
        costValue: number | null;
        retailValue: number | null;
        outOfStockCount: number;
        lowStockCount: number;
        missingCostVariants: number;
      }>>`
        SELECT
          COUNT(*)::int AS "totalVariants",
          COALESCE(SUM(pv."stockQuantity"), 0)::int AS "totalItems",
          SUM(pv."stockQuantity" * pv."costPrice")::float AS "costValue",
          SUM(pv."stockQuantity" * pv."sellingPrice")::float AS "retailValue",
          COUNT(*) FILTER (WHERE pv."stockQuantity" = 0)::int AS "outOfStockCount",
          COUNT(*) FILTER (WHERE pv."stockQuantity" <= pv."minStockLevel")::int AS "lowStockCount",
          COUNT(*) FILTER (WHERE pv."costPrice" <= 0)::int AS "missingCostVariants"
        FROM "ProductVariant" pv
        INNER JOIN "Product" p ON p.id = pv."productId"
        WHERE pv."isActive" = true AND p."isActive" = true
      `,
      prisma.$queryRaw<Array<{
        productName: string;
        categoryName: string;
        size: string;
        color: string;
        stockQuantity: number;
        minStockLevel: number;
      }>>`
        SELECT
          COALESCE(p."nameAr", p.name) AS "productName",
          COALESCE(c."nameAr", c.name) AS "categoryName",
          pv.size,
          pv.color,
          pv."stockQuantity",
          pv."minStockLevel"
        FROM "ProductVariant" pv
        INNER JOIN "Product" p ON p.id = pv."productId"
        INNER JOIN "Category" c ON c.id = p."categoryId"
        WHERE pv."isActive" = true
          AND p."isActive" = true
          AND pv."stockQuantity" <= pv."minStockLevel"
        ORDER BY pv."stockQuantity" ASC, p.name ASC
        LIMIT 20
      `,
      prisma.$queryRaw<Array<{ categoryName: string; quantity: number }>>`
        SELECT
          COALESCE(c."nameAr", c.name) AS "categoryName",
          COALESCE(SUM(pv."stockQuantity"), 0)::int AS quantity
        FROM "ProductVariant" pv
        INNER JOIN "Product" p ON p.id = pv."productId"
        INNER JOIN "Category" c ON c.id = p."categoryId"
        WHERE pv."isActive" = true AND p."isActive" = true
        GROUP BY c.id, c.name, c."nameAr"
        ORDER BY quantity DESC
        LIMIT 10
      `,
    ]);

    const summary = summaryRows[0];
    if (!summary) {
      return toolResult("لم تتوفر بيانات مخزون قابلة للتحليل.", [], {
        warnings: ["لم تُرجع قاعدة البيانات ملخصًا للمخزون."],
      });
    }
    const inventoryCostQuality = getCostQuality(summary.missingCostVariants);

    return toolResult(
      "حالة المخزون الحالية وفق حدود إعادة الطلب المسجلة.",
      [
        fact("inventory.totalVariants", "عدد المتغيرات النشطة", summary.totalVariants, "قاعدة بيانات المخزون", "وقت الاستعلام", "صنف"),
        fact("inventory.totalItems", "إجمالي الوحدات المتاحة", summary.totalItems, "قاعدة بيانات المخزون", "وقت الاستعلام", "وحدة"),
        fact("inventory.lowStock", "أصناف عند حد إعادة الطلب أو دونه", summary.lowStockCount, "minStockLevel المسجل", "وقت الاستعلام", "صنف"),
        fact("inventory.outOfStock", "أصناف نافدة", summary.outOfStockCount, "قاعدة بيانات المخزون", "وقت الاستعلام", "صنف"),
        fact(
          "inventory.costValue",
          "قيمة المخزون بالتكلفة المسجلة",
          inventoryCostQuality === "system" ? asNumber(summary.costValue) : null,
          "كمية المخزون × costPrice",
          "وقت الاستعلام",
          "عملة النظام غير محددة",
          inventoryCostQuality,
        ),
        fact(
          "inventory.missingCostVariants",
          "متغيرات بتكلفة غير مسجلة أو غير موجبة",
          summary.missingCostVariants,
          "فحص ProductVariant.costPrice",
          "وقت الاستعلام",
        ),
        fact("inventory.retailValue", "القيمة النظرية بأسعار البيع", asNumber(summary.retailValue), "كمية المخزون × sellingPrice", "وقت الاستعلام", "عملة النظام غير محددة"),
        ...categoryRows.map((item, index) => fact(
          `inventory.category.${index}`,
          `وحدات فئة ${item.categoryName}`,
          item.quantity,
          "ProductVariant.stockQuantity مجمع حسب Category",
          "وقت الاستعلام",
          "وحدة",
        )),
      ],
      {
        details: lowStockItems.map((item) => ({
          product: item.productName,
          category: item.categoryName,
          size: item.size,
          color: item.color,
          available: item.stockQuantity,
          reorderAt: item.minStockLevel,
        })),
        warnings: [
          "قائمة الأصناف منخفضة المخزون تعرض أول 20 صنفًا فقط.",
          "حد minStockLevel تنبيه تشغيلي وليس توقعًا لموعد النفاد.",
          ...(inventoryCostQuality === "unreliable"
            ? ["قيمة المخزون بالتكلفة غير معروضة لاعتمادها بسبب تكاليف صفرية أو غير موجبة."]
            : []),
        ],
      },
    );
  }

  if (name === "get_loyalty_summary") {
    const aggregate = await prisma.customer.aggregate({
      _count: { _all: true },
      _sum: { totalSpent: true, visitCount: true, loyaltyPoints: true },
    });
    const period = "كامل السجل حتى وقت الاستعلام";
    return toolResult("إحصاءات مجمعة عن قاعدة العملاء والولاء، دون بيانات فردية.", [
      fact("loyalty.customerCount", "عدد العملاء", aggregate._count._all, "تجميع Customer", period),
      fact("loyalty.totalSpent", "إجمالي الإنفاق المسجل للعملاء", asNumber(aggregate._sum.totalSpent), "تجميع Customer", period),
      fact("loyalty.visits", "إجمالي الزيارات المسجل", asNumber(aggregate._sum.visitCount), "تجميع Customer", period),
      fact("loyalty.points", "إجمالي نقاط الولاء المسجلة", asNumber(aggregate._sum.loyaltyPoints), "تجميع Customer", period),
    ]);
  }

  if (name === "get_sales_summary") {
    const range = resolveRange(input);
    const selectedChannel = input.channel;
    const saleWhere: Prisma.SaleWhereInput = {
      status: COMPLETED_SALE_STATUSES,
      createdAt: { gte: range.start, lt: range.end },
      ...(selectedChannel === "ALL" ? {} : { channel: selectedChannel }),
    };
    const [sales, salesCount, returns, returnsCount] = await Promise.all([
      prisma.sale.aggregate({
        where: saleWhere,
        _sum: { subtotal: true, totalAmount: true, discountAmount: true, taxAmount: true },
      }),
      prisma.sale.count({ where: saleWhere }),
      prisma.return.aggregate({
        where: {
          status: "APPROVED",
          createdAt: { gte: range.start, lt: range.end },
          ...(selectedChannel === "ALL" ? {} : { sale: { channel: selectedChannel } }),
        },
        _sum: { refundAmount: true },
      }),
      prisma.return.count({
        where: {
          status: "APPROVED",
          createdAt: { gte: range.start, lt: range.end },
          ...(selectedChannel === "ALL" ? {} : { sale: { channel: selectedChannel } }),
        },
      }),
    ]);
    const period = periodText(range);
    const totalSales = sales._sum?.totalAmount ?? null;
    const totalRefunds = returnsCount === 0
      ? 0
      : returns._sum?.refundAmount ?? null;
    const salesMetrics =
      salesCount > 0 &&
      sales._sum?.subtotal != null &&
      sales._sum.discountAmount != null &&
      totalSales != null &&
      totalRefunds != null
        ? calculateSalesReportMetrics({
            grossSalesBeforeDiscount: sales._sum.subtotal,
            totalDiscount: sales._sum.discountAmount,
            totalReturns: totalRefunds,
            accrualRevenue: totalSales,
            salesCount,
          })
        : null;
    return toolResult("إجماليات مبيعات مجمعة، دون قراءة الفواتير أو بيانات العملاء.", [
      fact("sales.count", "عدد عمليات البيع المشمولة", salesCount, "Sale.count", period, "عملية"),
      fact("sales.revenue", "إجمالي المبيعات قبل طرح المرتجعات", asNumber(totalSales), "Sale.totalAmount", period, "عملة النظام غير محددة"),
      fact("sales.discount", "إجمالي الخصومات", asNumber(sales._sum?.discountAmount), "Sale.discountAmount", period, "عملة النظام غير محددة"),
      fact("sales.tax", "إجمالي الضريبة المسجلة", asNumber(sales._sum?.taxAmount), "Sale.taxAmount", period, "عملة النظام غير محددة"),
      fact("returns.count", "عدد المرتجعات المعتمدة", returnsCount, "Return.count", period, "مرتجع"),
      fact("returns.refund", "إجمالي مبالغ الاسترداد", asNumber(totalRefunds), "Return.refundAmount", period, "عملة النظام غير محددة"),
      fact("sales.netAfterReturns", "صافي المبيعات بعد الخصم والمرتجعات", salesMetrics?.netSales ?? null, "calculateSalesReportMetrics في النظام", period, "عملة النظام غير محددة"),
      fact("sales.average", "متوسط البيع", salesMetrics?.averageSale ?? null, "calculateSalesReportMetrics في النظام", period, "عملة النظام غير محددة"),
    ], {
      warnings: [
        ...(salesCount === 0
          ? ["لا توجد عمليات بيع مطابقة للفترة؛ لا تُعرض المجاميع الفارغة كأصفار."]
          : []),
        ...(returnsCount > 0 && totalRefunds === null
          ? ["قيمة الاستردادات غير متاحة؛ لم يُحسب صافي المبيعات."]
          : []),
      ],
    });
  }

  if (name === "get_profit_summary") {
    const range = resolveRange(input);
    const selectedChannel = input.channel;
    const params = JSON.stringify({ from: range.from, to: range.to, channel: selectedChannel });
    const profit = await getCachedProfitReport(params);
    const saleWhere: Prisma.SaleWhereInput = {
      status: COMPLETED_SALE_STATUSES,
      createdAt: { gte: range.start, lt: range.end },
      ...(selectedChannel === "ALL" ? {} : { channel: selectedChannel }),
    };
    const [salesWithMissingCosts, missingReturnCosts] = await Promise.all([
      prisma.saleItem.count({
        where: { costPrice: { lte: 0 }, sale: saleWhere },
      }),
      prisma.returnItem.count({
        where: {
          costPrice: { lte: 0 },
          return: {
            status: "APPROVED",
            createdAt: { gte: range.start, lt: range.end },
            ...(selectedChannel === "ALL" ? {} : { sale: { channel: selectedChannel } }),
          },
        },
      }),
    ]);
    const period = periodText(range);
    const missingCostRows = salesWithMissingCosts + missingReturnCosts;
    const profitQuality = getCostQuality(missingCostRows);
    const canTrustProfit = canReportProfit(missingCostRows);
    const expensesAllocatedToChannel = selectedChannel === "ALL";
    const canTrustNetProfit = canTrustProfit && expensesAllocatedToChannel;
    const warnings = [
      ...(salesWithMissingCosts > 0 || missingReturnCosts > 0
        ? [`تم اكتشاف ${missingCostRows} بند بيع/مرتجع بتكلفة صفرية أو غير موجبة؛ لم تُعرض أرقام الربح والهامش.`]
        : []),
      "صافي الربح يعتمد على المصروفات المسجلة فقط؛ التكاليف الفعلية غير المسجلة لا يمكن اكتشافها من النظام.",
      ...(!expensesAllocatedToChannel
        ? ["المصروفات غير مصنفة حسب قناة البيع؛ لم يُعرض صافي الربح أو الهامش لهذه القناة."]
        : []),
      "النتيجة وفق تعريف تقرير الأرباح الحالي وليست قائمة مالية مدققة.",
    ];

    return toolResult("ملخص وفق حساب تقرير الأرباح الموجود في النظام.", [
      fact("profit.revenue", "الإيراد المسجل", asNumber(profit.revenue), "تقرير الأرباح", period, "عملة النظام غير محددة"),
      fact("profit.returns", "المرتجعات المستردة", asNumber(profit.totalReturns), "تقرير الأرباح", period, "عملة النظام غير محددة"),
      fact(
        "profit.missingCostRows",
        "بنود بتكلفة غير مسجلة أو غير موجبة",
        missingCostRows,
        "فحص SaleItem وReturnItem",
        period,
      ),
      fact("profit.cogs", "تكلفة البضاعة المباعة", canTrustProfit ? asNumber(profit.costOfGoodsSold) : null, "لقطات تكلفة SaleItem وReturnItem", period, "عملة النظام غير محددة", profitQuality),
      fact("profit.gross", "إجمالي الربح", canTrustProfit ? asNumber(profit.grossProfit) : null, "حساب تقرير الأرباح الحالي", period, "عملة النظام غير محددة", profitQuality),
      fact(
        expensesAllocatedToChannel ? "profit.expenses" : "profit.expensesAllChannels",
        expensesAllocatedToChannel ? "المصروفات المسجلة" : "مصروفات المتجر المسجلة (كل القنوات)",
        asNumber(profit.totalExpenses),
        "تقرير المصروفات الحالي",
        period,
        "عملة النظام غير محددة",
      ),
      fact("profit.net", "صافي الربح المحسوب", canTrustNetProfit ? asNumber(profit.netProfit) : null, "حساب تقرير الأرباح الحالي", period, "عملة النظام غير محددة", canTrustNetProfit ? profitQuality : "unreliable"),
      fact("profit.margin", "هامش الربح المحسوب", canTrustNetProfit ? asNumber(profit.profitMargin) : null, "حساب تقرير الأرباح الحالي", period, "%", canTrustNetProfit ? profitQuality : "unreliable"),
    ], { warnings });
  }

  if (name === "get_top_products") {
    const range = resolveRange(input);
    const products = await getCachedTopProducts(JSON.stringify({
      ...range,
      limit: input.limit,
      channel: input.channel,
    }));
    return toolResult(`الأكثر مبيعًا وفق تقرير المنتجات الحالي · الفترة: ${periodText(range)} · القناة: ${input.channel}.`, [], {
      details: products.map((product) => ({
        product: product.productName,
        quantity: product.quantitySold,
        revenue: product.revenue,
        grossProfit: product.missingCostRows > 0 ? null : product.profit,
        profitQuality: product.missingCostRows > 0 ? "unreliable" : "system",
      })),
      warnings: [
        ...(products.length === 0 ? ["لا توجد بيانات منتجات مطابقة للفترة."] : []),
        ...(products.some((product) => product.missingCostRows > 0)
          ? ["لم يُعرض ربح بعض المنتجات لوجود تكلفة صفرية أو غير موجبة في بنودها."]
          : []),
      ],
    });
  }

  if (name === "get_sales_by_channel") {
    const range = resolveRange(input);
    const groups = await prisma.sale.groupBy({
      by: ["channel"],
      where: {
        status: COMPLETED_SALE_STATUSES,
        createdAt: { gte: range.start, lt: range.end },
        ...(input.channel === "ALL" ? {} : { channel: input.channel }),
      },
      _count: { _all: true },
      _sum: { totalAmount: true },
    });
    return toolResult("تجميع المبيعات حسب قناة البيع، قبل طرح المرتجعات.", [
      ...groups.map((group) => fact(
        `channel.${group.channel}.revenue`,
        `مبيعات ${group.channel}`,
        asNumber(group._sum.totalAmount),
        "Sale.groupBy(channel)",
        periodText(range),
        "عملة النظام غير محددة",
      )),
      ...groups.map((group) => fact(
        `channel.${group.channel}.count`,
        `عدد عمليات ${group.channel}`,
        group._count._all,
        "Sale.groupBy(channel)",
        periodText(range),
        "عملية",
      )),
    ], {
      warnings: groups.length === 0 ? ["لا توجد مبيعات في الفترة المطلوبة."] : [],
    });
  }

  if (name === "get_expenses_and_returns") {
    const range = resolveRange(input);
    const [expenseGroups, returns] = await Promise.all([
      prisma.expense.groupBy({
        by: ["category"],
        where: { expenseDate: { gte: range.start, lt: range.end } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.return.aggregate({
        where: {
          status: "APPROVED",
          createdAt: { gte: range.start, lt: range.end },
          ...(input.channel === "ALL" ? {} : { sale: { channel: input.channel } }),
        },
        _sum: { refundAmount: true },
        _count: { _all: true },
      }),
    ]);
    const facts = expenseGroups.map((group, index) => fact(
      `expenses.${index}`,
      `مصروفات ${group.category}`,
      asNumber(group._sum.amount),
      "Expense.groupBy(category)",
      periodText(range),
      "عملة النظام غير محددة",
    ));
    facts.push(
      fact("returns.amount", "الاستردادات المعتمدة", asNumber(returns._sum.refundAmount), "Return.aggregate(status=APPROVED)", periodText(range), "عملة النظام غير محددة"),
      fact("returns.count", "عدد المرتجعات المعتمدة", returns._count._all, "Return.aggregate(status=APPROVED)", periodText(range), "مرتجع"),
    );
    return toolResult("مصروفات مصنفة ومرتجعات مجمعة، دون سجلات فردية.", facts, {
      warnings: input.channel === "ALL"
        ? []
        : ["المصروفات تشمل كل القنوات لعدم وجود تصنيف قناة لها؛ المرتجعات فقط قُيدت بالقناة المختارة."],
    });
  }

  if (name === "get_category_performance") {
    const range = resolveRange(input);
    const categories = await prisma.$queryRaw<Array<{
      categoryName: string;
      quantity: number;
      revenue: number;
    }>>`
      SELECT
        COALESCE(c."nameAr", c.name) AS "categoryName",
        SUM(si.quantity)::int AS quantity,
        SUM(si."totalPrice")::float AS revenue
      FROM "SaleItem" si
      INNER JOIN "Sale" s ON s.id = si."saleId"
      INNER JOIN "ProductVariant" pv ON pv.id = si."variantId"
      INNER JOIN "Product" p ON p.id = pv."productId"
      INNER JOIN "Category" c ON c.id = p."categoryId"
      WHERE s.status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
        AND s."createdAt" >= ${range.start}
        AND s."createdAt" < ${range.end}
        AND (${input.channel === "ALL"} OR s.channel::text = ${input.channel})
      GROUP BY c.id, c.name, c."nameAr"
      ORDER BY revenue DESC
      LIMIT 20
    `;
    return toolResult(`مبيعات مجمعة حسب الفئة من بنود البيع · الفترة: ${periodText(range)} · القناة: ${input.channel}.`, [], {
      details: categories.map((item) => ({
        category: item.categoryName,
        quantity: item.quantity,
        revenue: item.revenue,
      })),
      warnings: categories.length === 0 ? ["لا توجد مبيعات فئات للفترة المطلوبة."] : [],
    });
  }

  if (name === "analyze_product_sales") {
    const range = resolveRange(input);
    const match = await findProductByName(input.productName);
    if (!match.product) {
      return toolResult(
        match.candidates.length
          ? "تطابق اسم المنتج مع أكثر من صنف؛ اطلب توضيح الاسم."
          : "لم يُعثر على منتج نشط بهذا الاسم.",
        [],
        { details: match.candidates.map((product) => ({ product })) },
      );
    }

    const aggregate = await getNetProductTotals(match.product.id, range, input.channel);
    const displayName = match.product.nameAr || match.product.name;
    const hasRows = (aggregate?.saleRows ?? 0) + (aggregate?.returnRows ?? 0) > 0;
    return toolResult(`تحليل إجمالي للصنف ${displayName}.`, [
      fact("product.name", "المنتج", displayName, "Product.name/nameAr"),
      fact("product.category", "الفئة", match.product.category.nameAr || match.product.category.name, "Category.name/nameAr"),
      fact("product.quantity", "صافي الكمية بعد المرتجعات", hasRows ? asNumber(aggregate?.quantity) : null, "SaleItem ناقص ReturnItem", periodText(range), "وحدة"),
      fact("product.revenue", "صافي قيمة البنود بعد المرتجعات", hasRows ? asNumber(aggregate?.revenue) : null, "SaleItem.totalPrice ناقص ReturnItem.totalPrice", periodText(range), "عملة النظام غير محددة"),
      fact(
        "product.cost",
        "صافي التكلفة المسجلة",
        hasRows && aggregate?.missingCostRows === 0 ? asNumber(aggregate.cost) : null,
        "لقطات تكلفة موزونة بالكمية",
        periodText(range),
        "عملة النظام غير محددة",
        aggregate?.missingCostRows === 0 && aggregate.cost !== null
          ? "system"
          : "unreliable",
      ),
    ], {
      warnings: [
        ...(!hasRows ? ["لا توجد بنود بيع أو مرتجعات مسجلة لهذا المنتج في الفترة."] : []),
        ...(aggregate?.missingCostRows
          ? ["توجد لقطات تكلفة صفرية/غير موجبة؛ لا تعرض هذه الأداة تكلفة أو ربحًا كحقيقة."]
          : []),
      ],
    });
  }

  if (name === "forecast_sales") {
    const hasExplicitRange = Boolean(input.from || input.to);
    let range: DateRange;
    let days: number;
    const latestCompleteDate = new Date(
      `${getEgyptBusinessDateKey()}T00:00:00.000Z`,
    );
    latestCompleteDate.setUTCDate(latestCompleteDate.getUTCDate() - 1);
    const latestCompleteDateKey = latestCompleteDate.toISOString().slice(0, 10);
    if (hasExplicitRange) {
      range = resolveRange(input);
      days = rangeDurationDays(range);
      if (days < 14 || days > 90) {
        return toolResult("الفترة المحددة لا تناسب التوقع المتاح.", [], {
          warnings: ["يحتاج التوقع إلى فترة محددة بين 14 و90 يومًا."],
        });
      }
      if (range.to > latestCompleteDateKey) {
        return toolResult("لم يُنتج توقع لأن الفترة تشمل يومًا غير مكتمل.", [], {
          warnings: [`يجب أن تنتهي الفترة في ${latestCompleteDateKey} أو قبله.`],
        });
      }
    } else {
      days = input.days;
      const toDate = latestCompleteDate;
      const fromDate = new Date(toDate);
      fromDate.setUTCDate(fromDate.getUTCDate() - days + 1);
      range = resolveRange({
        from: fromDate.toISOString().slice(0, 10),
        to: toDate.toISOString().slice(0, 10),
      });
    }

    const daily = await prisma.$queryRaw<Array<{ date: string; revenue: number }>>`
      WITH daily_sales AS (
        SELECT
          ((s."createdAt" AT TIME ZONE 'Africa/Cairo') - INTERVAL '3 hours')::date::text AS date,
          SUM(s."totalAmount")::float AS amount
        FROM "Sale" s
        WHERE s.status IN ('COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED')
          AND s."createdAt" >= ${range.start} AND s."createdAt" < ${range.end}
          AND (${input.channel === "ALL"} OR s.channel::text = ${input.channel})
        GROUP BY date
      ),
      daily_returns AS (
        SELECT
          ((r."createdAt" AT TIME ZONE 'Africa/Cairo') - INTERVAL '3 hours')::date::text AS date,
          SUM(r."refundAmount")::float AS amount
        FROM "Return" r
        INNER JOIN "Sale" s ON s.id = r."saleId"
        WHERE r.status = 'APPROVED'
          AND r."createdAt" >= ${range.start} AND r."createdAt" < ${range.end}
          AND (${input.channel === "ALL"} OR s.channel::text = ${input.channel})
        GROUP BY date
      )
      SELECT COALESCE(s.date, r.date) AS date,
        COALESCE(s.amount, 0) - COALESCE(r.amount, 0) AS revenue
      FROM daily_sales s
      FULL OUTER JOIN daily_returns r ON r.date = s.date
      ORDER BY date
    `;
    const series = buildCompleteDailySeries(daily, range.from, days);
    if (!series) {
      return toolResult("لم يُنتج توقع لأن اكتمال بيانات كل يوم في الفترة غير مثبت.", [], {
        warnings: ["يُشترط وجود سجل يومي لكل يوم محدد؛ الأيام الغائبة لا تُحوّل إلى صفر."],
      });
    }
    const forecast = calculateSalesForecast(series);
    if (!forecast) {
      return toolResult("البيانات اليومية المتاحة غير كافية لإنتاج تقدير اتجاهي.", [], {
        warnings: ["يلزم وجود سلسلة يومية كاملة تتضمن حركة مسجلة؛ لا يُنتج التقدير من بيانات ناقصة."],
      });
    }
    return toolResult("تقدير اتجاهي حسابي للمبيعات اليومية للفترة التالية، وليس وعدًا أو تنبؤًا موسميًا.", [
      fact("forecast.historyAverage", "متوسط صافي الإيراد اليومي التاريخي", forecast.averageDailyRevenue, "متوسط يومي للمبيعات بعد المرتجعات", periodText(range), "عملة النظام غير محددة/يوم", "estimate"),
      fact("forecast.projectedDaily", "تقدير صافي الإيراد اليومي للفترة التالية", forecast.projectedDailyRevenue, "متوسط النصف الثاني مع امتداد نصف فرق النصفين", "تقدير للأيام السبعة التالية", "عملة النظام غير محددة/يوم", "estimate"),
      fact("forecast.projectedSevenDays", "تقدير مجموع الأيام السبعة التالية", forecast.projectedSevenDayRevenue, "تقدير يومي × 7", "الأيام السبعة التالية", "عملة النظام غير محددة", "estimate"),
    ], {
      warnings: [
        "تقدير بسيط من بيانات فترة واحدة؛ لا يراعي الموسمية أو الحملات أو تغير الأسعار.",
        `بُني التقدير على نقاط مسجلة لكل يوم من الفترة ${periodText(range)}؛ وجود نقطة لا يثبت اكتمال تسجيل معاملات ذلك اليوم، لذا فالثقة منخفضة ويلزم التحقق من التقارير الأصلية.`,
      ],
    });
  }

  if (name === "simulate_price_change") {
    const range = resolveRange(input);
    const match = await findProductByName(input.productName);
    if (!match.product) {
      return toolResult(
        match.candidates.length ? "اسم المنتج غير فريد؛ اطلب تحديد الصنف." : "لم يُعثر على المنتج.",
        [],
        { details: match.candidates.map((product) => ({ product })) },
      );
    }
    const aggregate = await getNetProductTotals(match.product.id, range, input.channel);
    const quantity = asNumber(aggregate?.quantity);
    const sales = asNumber(aggregate?.revenue);
    const costs = asNumber(aggregate?.cost);
    if (
      !aggregate ||
      aggregate.saleRows + aggregate.returnRows === 0 ||
      quantity === null ||
      sales === null
    ) {
      return toolResult("لا توجد بيانات كمية وإيراد كافية لمحاكاة تغيير السعر.", [], {
        warnings: ["لم تُعرض أصفار بديلة لبيانات مبيعات غير متاحة."],
      });
    }
    const profitQuality =
      costs !== null && getCostQuality(aggregate.missingCostRows) === "system"
        ? "system"
        : "unreliable";
    const simulation = profitQuality === "system" && costs !== null
      ? simulateStableVolumePriceChange({
          netRevenue: sales,
          netCost: costs,
          changePercent: input.priceChangePercent,
        })
      : null;
    return toolResult("محاكاة ثابتة للكمية المباعة؛ لا تغيّر السعر الفعلي ولا تتوقع استجابة الطلب.", [
      fact("simulation.product", "المنتج", match.product.nameAr || match.product.name, "Product.name/nameAr"),
      fact("simulation.quantity", "الكمية التاريخية المفترضة ثابتة", quantity, "SaleItem.aggregate", periodText(range), "وحدة"),
      fact("simulation.revenue", "الإيراد التاريخي المستخدم", sales, "SaleItem.totalPrice", periodText(range), "عملة النظام غير محددة"),
      fact("simulation.changedRevenue", "الإيراد الافتراضي مع تغيير السعر", simulation?.simulatedRevenue ?? null, "محاكاة سعر مع ثبات الكمية", periodText(range), "عملة النظام غير محددة"),
      fact("simulation.currentProfit", "الربح على التكلفة المسجلة", simulation?.currentProfit ?? null, "إيراد البنود - التكلفة المسجلة", periodText(range), "عملة النظام غير محددة", profitQuality),
      fact("simulation.changedProfit", "الربح الافتراضي على التكلفة المسجلة", simulation?.simulatedProfit ?? null, "محاكاة سعر مع ثبات الكمية", periodText(range), "عملة النظام غير محددة", profitQuality),
    ], {
      warnings: [
        `التغيير المفترض في السعر: ${input.priceChangePercent}%.`,
        ...(aggregate.missingCostRows > 0 ? ["تعذر حساب أثر الربح؛ بعض لقطات تكلفة البيع/المرتجع صفرية أو غير موجبة."] : []),
        "الإيراد التاريخي صافي بعد المرتجعات، وتغيير السعر مطبق على صافي الإيراد مع افتراض ثبات الكمية.",
        "المحاكاة لا تشمل مرونة الطلب أو تغيّر الكميات أو المصروفات أو الضرائب.",
      ],
    });
  }

  if (name === "suggest_purchase_coverage") {
    const match = await findProductByName(input.productName);
    if (!match.product) {
      return toolResult(
        match.candidates.length ? "اسم المنتج غير فريد؛ اطلب تحديد الصنف." : "لم يُعثر على المنتج.",
        [],
        { details: match.candidates.map((product) => ({ product })) },
      );
    }
    const hasExplicitRange = Boolean(input.from || input.to);
    let range: DateRange;
    if (hasExplicitRange) {
      range = resolveRange(input);
    } else {
      const endDate = new Date(`${getEgyptBusinessDateKey()}T00:00:00.000Z`);
      const startDate = new Date(endDate);
      startDate.setUTCDate(startDate.getUTCDate() - 29);
      range = resolveRange({
        from: startDate.toISOString().slice(0, 10),
        to: endDate.toISOString().slice(0, 10),
      });
    }
    const observationDays = rangeDurationDays(range);
    const [sales, returned, stock] = await Promise.all([
      prisma.saleItem.aggregate({
        where: {
          variant: { productId: match.product.id },
          sale: {
            status: COMPLETED_SALE_STATUSES,
            createdAt: { gte: range.start, lt: range.end },
            ...(input.channel === "ALL" ? {} : { channel: input.channel }),
          },
        },
        _count: { _all: true },
        _sum: { quantity: true },
      }),
      prisma.returnItem.aggregate({
        where: {
          variant: { productId: match.product.id },
          return: {
            status: "APPROVED",
            createdAt: { gte: range.start, lt: range.end },
            ...(input.channel === "ALL"
              ? {}
              : { sale: { channel: input.channel } }),
          },
        },
        _count: { _all: true },
        _sum: { quantity: true },
      }),
      prisma.productVariant.aggregate({
        where: { productId: match.product.id, isActive: true },
        _sum: { stockQuantity: true },
      }),
    ]);
    const soldQuantity = asNumber(sales._sum.quantity);
    const returnedQuantity = returned._count._all === 0
      ? 0
      : asNumber(returned._sum.quantity);
    const quantitySold =
      soldQuantity !== null && returnedQuantity !== null
        ? soldQuantity - returnedQuantity
        : null;
    const stockQuantity = asNumber(stock._sum.stockQuantity);
    if (
      sales._count._all + returned._count._all === 0 ||
      quantitySold === null ||
      stockQuantity === null ||
      quantitySold <= 0
    ) {
      return toolResult("لا توجد بيانات كافية لتقدير تغطية المخزون.", [], {
        warnings: ["تحتاج المحاكاة إلى صافي طلب موجب ومخزون مسجل؛ لم يُفترض أن غياب البيانات يساوي صفرًا."],
      });
    }
    const dailyRate = quantitySold / observationDays;
    const suggestedCoverage = Math.max(0, Math.ceil(dailyRate * input.coverDays - stockQuantity));
    return toolResult("تقدير تغطية من معدل البيع والمخزون الحالي فقط؛ ليس أمر شراء.", [
      fact("purchase.product", "المنتج", match.product.nameAr || match.product.name, "Product.name/nameAr"),
      fact("purchase.sold30Days", "صافي الوحدات بعد المرتجعات في فترة الرصد", quantitySold, "SaleItem ناقص ReturnItem", periodText(range), "وحدة"),
      fact("purchase.stock", "المخزون النشط الحالي", stockQuantity, "ProductVariant.stockQuantity", "وقت الاستعلام", "وحدة"),
      fact("purchase.coverDays", "مدة التغطية المفترضة", input.coverDays, "مدخل المستخدم", undefined, "يوم"),
      fact("purchase.suggested", "كمية تغطية افتراضية", suggestedCoverage, "معدل البيع اليومي × مدة التغطية - المخزون", "سيناريو افتراضي", "وحدة"),
    ], {
      warnings: [
        "لا تتضمن المحاكاة مهلة التوريد أو الطلبات المفتوحة أو الموسمية أو حد السيولة.",
        "الكمية نتيجة سيناريو حسابي لا توصية شراء مؤكدة.",
      ],
    });
  }

  if (name === "get_purchase_summary") {
    const range = resolveRange(input);
    const groups = await prisma.purchase.groupBy({
      by: ["status"],
      where: { createdAt: { gte: range.start, lt: range.end } },
      _sum: { totalAmount: true },
      _count: { _all: true },
    });
    return toolResult("إجماليات المشتريات حسب الحالة دون بيانات المورد أو رقم الفاتورة.", [
      ...groups.map((group, index) => fact(
        `purchases.${index}.amount`,
        `قيمة المشتريات ${group.status}`,
        asNumber(group._sum.totalAmount),
        "Purchase.groupBy(status)",
        periodText(range),
        "عملة النظام غير محددة",
      )),
      ...groups.map((group, index) => fact(
        `purchases.${index}.count`,
        `عدد المشتريات ${group.status}`,
        group._count._all,
        "Purchase.groupBy(status)",
        periodText(range),
        "عملية",
      )),
    ]);
  }

  throw new Error("UNKNOWN_ASSISTANT_TOOL");
}

export async function executeAssistantTool(name: string, input: unknown): Promise<AssistantToolResult> {
  await requireAssistantAdmin();
  const definition = ASSISTANT_TOOL_DEFINITIONS.find(
    (item) => item.function.name === name,
  );
  if (!definition) {
    throw new Error("UNKNOWN_ASSISTANT_TOOL");
  }
  return executeTool(definition.function.name, input);
}

export function getAssistantToolDefinitions() {
  return ASSISTANT_TOOL_DEFINITIONS.map((tool) => ({
    type: tool.type,
    function: {
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters as Record<string, unknown>,
    },
  }));
}
