export interface SalesForecastResult {
  averageDailyRevenue: number;
  projectedDailyRevenue: number;
  projectedSevenDayRevenue: number;
}

export interface DailyRevenuePoint {
  date: string;
  revenue: number;
}

export function buildCompleteDailySeries(
  points: DailyRevenuePoint[],
  from: string,
  days: number,
): number[] | null {
  if (!Number.isInteger(days) || days < 14 || days > 90) return null;

  const observations = new Map<string, number>();
  for (const point of points) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(point.date) ||
      !Number.isFinite(point.revenue) ||
      observations.has(point.date)
    ) {
      return null;
    }
    observations.set(point.date, point.revenue);
  }

  const series: number[] = [];
  for (let index = 0; index < days; index += 1) {
    const date = new Date(`${from}T12:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    const value = observations.get(key);
    if (value === undefined) return null;
    series.push(value);
  }
  return series;
}

export function calculateSalesForecast(
  dailyNetRevenue: number[],
): SalesForecastResult | null {
  if (
    dailyNetRevenue.length < 14 ||
    dailyNetRevenue.some((value) => !Number.isFinite(value)) ||
    !dailyNetRevenue.some((value) => value !== 0)
  ) {
    return null;
  }

  const averageDailyRevenue =
    dailyNetRevenue.reduce((total, value) => total + value, 0) /
    dailyNetRevenue.length;
  const split = Math.floor(dailyNetRevenue.length / 2);
  const firstHalf = dailyNetRevenue.slice(0, split);
  const secondHalf = dailyNetRevenue.slice(split);
  const meanFirst =
    firstHalf.reduce((total, value) => total + value, 0) / firstHalf.length;
  const meanSecond =
    secondHalf.reduce((total, value) => total + value, 0) / secondHalf.length;
  const projectedDailyRevenue = Math.max(
    0,
    meanSecond + (meanSecond - meanFirst) / 2,
  );

  return {
    averageDailyRevenue,
    projectedDailyRevenue,
    projectedSevenDayRevenue: projectedDailyRevenue * 7,
  };
}

export function simulateStableVolumePriceChange(input: {
  netRevenue: number;
  netCost: number | null;
  changePercent: number;
}) {
  if (
    !Number.isFinite(input.netRevenue) ||
    !Number.isFinite(input.changePercent) ||
    input.changePercent < -80 ||
    input.changePercent > 100 ||
    (input.netCost !== null && !Number.isFinite(input.netCost))
  ) {
    throw new RangeError("Invalid price simulation input");
  }

  const simulatedRevenue = input.netRevenue * (1 + input.changePercent / 100);
  return {
    currentProfit:
      input.netCost === null ? null : input.netRevenue - input.netCost,
    simulatedRevenue,
    simulatedProfit:
      input.netCost === null ? null : simulatedRevenue - input.netCost,
  };
}
