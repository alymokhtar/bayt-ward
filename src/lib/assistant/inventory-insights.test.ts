import assert from "node:assert/strict";
import test from "node:test";
import {
  buildInventoryInsightsContext,
  calculateInventoryVariantInsight,
} from "./inventory-insights";
import { normalizeFinalStoreText } from "./output-normalizer";

test("calculates daily sales and coverage while avoiding division by zero", () => {
  const withSales = calculateInventoryVariantInsight({
    variantId: "variant-1",
    productName: "طرحة",
    color: "أسود",
    size: "مقاس واحد",
    stockQuantity: 20,
    minStockLevel: 5,
    soldQuantity: 60,
    periodDays: 30,
  });
  assert.equal(withSales.averageDailySales, 2);
  assert.equal(withSales.coverageDays, 10);
  assert.equal(withSales.classification, "fast");

  const withoutSales = calculateInventoryVariantInsight({
    variantId: "variant-2",
    productName: "طرحة",
    color: "أبيض",
    size: "مقاس واحد",
    stockQuantity: 12,
    minStockLevel: 5,
    soldQuantity: 0,
    periodDays: 30,
  });
  assert.equal(withoutSales.averageDailySales, 0);
  assert.equal(withoutSales.coverageDays, null);
  assert.equal(withoutSales.classification, "slow");
});

test("classifies near-reorder variants and slow versus fast variants", () => {
  const nearReorder = calculateInventoryVariantInsight({
    variantId: "variant-1",
    productName: "طرحة",
    color: "رمادي",
    size: "مقاس واحد",
    stockQuantity: 3,
    minStockLevel: 5,
    soldQuantity: 90,
    periodDays: 30,
  });
  assert.equal(nearReorder.classification, "near_reorder");

  const slow = calculateInventoryVariantInsight({
    variantId: "variant-2",
    productName: "طرحة",
    color: "كحلي",
    size: "مقاس واحد",
    stockQuantity: 30,
    minStockLevel: 5,
    soldQuantity: 3,
    periodDays: 30,
  });
  assert.equal(slow.classification, "slow");
});

test("inventory insight text is normalized against internal names", () => {
  const context = buildInventoryInsightsContext([{
    variantId: "variant-1",
    productName: "طرحة",
    color: "أسود",
    size: "مقاس واحد",
    stockQuantity: 20,
    minStockLevel: 5,
    soldQuantity: 60,
    periodDays: 30,
    averageDailySales: 2,
    coverageDays: 10,
    classification: "fast",
  }]);
  const normalized = normalizeFinalStoreText(
    `${context} getInventoryVariantInsights calculateInventoryVariantInsight inventory-insights.ts`,
  );

  assert.doesNotMatch(normalized, /getInventoryVariantInsights|calculateInventoryVariantInsight|inventory-insights\.ts/);
  assert.match(normalized, /قراءة حركة المخزون/);
  assert.match(normalized, /تحليل متغير المخزون/);
  assert.match(normalized, /تحليل حركة المخزون/);
});
