import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCompleteDailySeries,
  calculateSalesForecast,
  simulateStableVolumePriceChange,
} from "./analytics";

test("sales forecast returns null for too few or non-finite observations", () => {
  assert.equal(calculateSalesForecast(Array(13).fill(10)), null);
  assert.equal(calculateSalesForecast([10, 12, Number.NaN, ...Array(11).fill(8)]), null);
});

test("sales forecast uses the actual daily series and reports a deterministic seven-day projection", () => {
  const result = calculateSalesForecast([...Array(14).fill(10), ...Array(14).fill(20)]);
  assert.deepEqual(result, {
    averageDailyRevenue: 15,
    projectedDailyRevenue: 25,
    projectedSevenDayRevenue: 175,
  });
});

test("daily series refuses to turn missing dates into zero-sales days", () => {
  const incompleteSeries = Array.from({ length: 14 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 2, index + 1)).toISOString().slice(0, 10),
    revenue: 20,
  })).filter((point) => point.date !== "2026-03-02");
  assert.deepEqual(
    buildCompleteDailySeries(incompleteSeries, "2026-03-01", 14),
    null,
  );
  assert.deepEqual(
    buildCompleteDailySeries([
      { date: "2026-03-01", revenue: 20 },
      { date: "2026-03-02", revenue: 0 },
      { date: "2026-03-03", revenue: 30 },
      ...Array.from({ length: 11 }, (_, index) => ({
        date: new Date(Date.UTC(2026, 2, index + 4)).toISOString().slice(0, 10),
        revenue: 10,
      })),
    ], "2026-03-01", 14)?.length,
    14,
  );
});

test("price simulation preserves cost and exposes the stable-volume assumption in its inputs", () => {
  assert.deepEqual(
    simulateStableVolumePriceChange({
      netRevenue: 1000,
      netCost: 600,
      changePercent: -10,
    }),
    {
      currentProfit: 400,
      simulatedRevenue: 900,
      simulatedProfit: 300,
    },
  );
  assert.equal(
    simulateStableVolumePriceChange({
      netRevenue: 1000,
      netCost: null,
      changePercent: 10,
    }).simulatedProfit,
    null,
  );
});
