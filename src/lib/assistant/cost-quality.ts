export type CostQuality = "system" | "unreliable";

export function getCostQuality(missingCostRows: number): CostQuality {
  return Number.isInteger(missingCostRows) && missingCostRows === 0
    ? "system"
    : "unreliable";
}

export function canReportProfit(missingCostRows: number): boolean {
  return getCostQuality(missingCostRows) === "system";
}
