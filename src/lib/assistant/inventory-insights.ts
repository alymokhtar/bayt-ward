import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export type InventoryMovementClass =
  | "fast"
  | "slow"
  | "near_reorder";

export interface InventoryVariantInsightInput {
  variantId: string;
  productName: string;
  color: string;
  size: string;
  stockQuantity: number;
  minStockLevel: number;
  soldQuantity: number;
  periodDays: number;
}

export interface InventoryVariantInsight extends InventoryVariantInsightInput {
  averageDailySales: number;
  coverageDays: number | null;
  classification: InventoryMovementClass;
}

export const INVENTORY_INSIGHT_CLASSES: Record<
  InventoryMovementClass,
  { label: string; description: string }
> = {
  fast: {
    label: "سريع الحركة",
    description: "متوسط بيع مرتفع وتغطية قصيرة.",
  },
  slow: {
    label: "بطيء أو راكد",
    description: "مبيعات منخفضة أو غياب مبيعات خلال فترة الرصد.",
  },
  near_reorder: {
    label: "قارب على النفاد",
    description: "الكمية الحالية عند حد إعادة الطلب أو أقل منه.",
  },
};

export function classifyInventoryVariant(
  stockQuantity: number,
  minStockLevel: number,
  averageDailySales: number,
): InventoryMovementClass {
  if (stockQuantity <= minStockLevel) return "near_reorder";
  if (averageDailySales >= 1) return "fast";
  return "slow";
}

export function calculateInventoryVariantInsight(
  input: InventoryVariantInsightInput,
): InventoryVariantInsight {
  const safePeriodDays = Number.isFinite(input.periodDays) && input.periodDays > 0
    ? input.periodDays
    : 30;
  const averageDailySales =
    input.soldQuantity > 0
      ? input.soldQuantity / safePeriodDays
      : 0;
  const coverageDays =
    averageDailySales > 0
      ? input.stockQuantity / averageDailySales
      : null;

  return {
    ...input,
    periodDays: safePeriodDays,
    averageDailySales,
    coverageDays,
    classification: classifyInventoryVariant(
      input.stockQuantity,
      input.minStockLevel,
      averageDailySales,
    ),
  };
}

export async function getInventoryVariantInsights(
  periodDays = 30,
  now = new Date(),
): Promise<InventoryVariantInsight[]> {
  const safePeriodDays = Number.isInteger(periodDays)
    ? Math.min(Math.max(periodDays, 1), 90)
    : 30;
  const startDate = new Date(now);
  startDate.setUTCDate(startDate.getUTCDate() - safePeriodDays);

  const completedSaleStatuses: Prisma.SaleWhereInput["status"] = {
    in: ["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED"],
  };

  const [variants, soldGroups] = await Promise.all([
    prisma.productVariant.findMany({
      where: { isActive: true },
      select: {
        id: true,
        size: true,
        color: true,
        stockQuantity: true,
        minStockLevel: true,
        product: { select: { name: true, nameAr: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.saleItem.groupBy({
      by: ["variantId"],
      where: {
        sale: {
          status: completedSaleStatuses,
          createdAt: { gte: startDate, lt: now },
        },
      },
      _sum: { quantity: true },
    }),
  ]);

  const soldByVariant = new Map(
    soldGroups.map((group) => [group.variantId, group._sum.quantity ?? 0]),
  );

  return variants.map((variant) =>
    calculateInventoryVariantInsight({
      variantId: variant.id,
      productName: variant.product.nameAr || variant.product.name,
      color: variant.color,
      size: variant.size,
      stockQuantity: variant.stockQuantity,
      minStockLevel: variant.minStockLevel,
      soldQuantity: soldByVariant.get(variant.id) ?? 0,
      periodDays: safePeriodDays,
    }),
  );
}

export function buildInventoryInsightsContext(
  insights: InventoryVariantInsight[],
): string {
  const rows = insights
    .slice(0, 40)
    .map((insight) => {
      const coverage = insight.coverageDays === null
        ? "غير متاح لعدم وجود مبيعات"
        : `${insight.coverageDays.toFixed(1)} يوماً`;
      const category = INVENTORY_INSIGHT_CLASSES[insight.classification].label;
      return [
        `${insight.productName} — اللون ${insight.color} — المقاس ${insight.size}`,
        `الكمية ${insight.stockQuantity}`,
        `المبيعات ${insight.soldQuantity} خلال ${insight.periodDays} يوماً`,
        `المعدل ${insight.averageDailySales.toFixed(2)} يومياً`,
        `التغطية ${coverage}`,
        `التصنيف ${category}`,
      ].join(" | ");
    });
  return rows.length
    ? `ملخص موثّق لحركة المخزون على مستوى المتغيرات:\n${rows.join("\n")}`
    : "لا توجد بيانات متغيرات نشطة موثّقة لعرضها.";
}
