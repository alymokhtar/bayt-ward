import type {
  AssistantFilters,
  AssistantToolName,
} from "./types";

const DATE_FILTERED_TOOLS = new Set<AssistantToolName>([
  "get_sales_summary",
  "get_profit_summary",
  "get_top_products",
  "get_sales_by_channel",
  "get_expenses_and_returns",
  "get_category_performance",
  "analyze_product_sales",
  "forecast_sales",
  "simulate_price_change",
  "suggest_purchase_coverage",
  "get_purchase_summary",
]);

const CHANNEL_FILTERED_TOOLS = new Set<AssistantToolName>([
  "get_sales_summary",
  "get_profit_summary",
  "get_top_products",
  "get_sales_by_channel",
  "get_expenses_and_returns",
  "get_category_performance",
  "analyze_product_sales",
  "forecast_sales",
  "simulate_price_change",
  "suggest_purchase_coverage",
]);

export function applyAssistantFilters(
  toolName: AssistantToolName,
  rawArguments: unknown,
  filters: AssistantFilters,
): unknown {
  if (
    !rawArguments ||
    typeof rawArguments !== "object" ||
    Array.isArray(rawArguments)
  ) {
    return rawArguments;
  }

  const args: Record<string, unknown> = {
    ...(rawArguments as Record<string, unknown>),
  };
  if (DATE_FILTERED_TOOLS.has(toolName) && (filters.from || filters.to)) {
    delete args.from;
    delete args.to;
    if (filters.from) args.from = filters.from;
    if (filters.to) args.to = filters.to;
  }
  if (CHANNEL_FILTERED_TOOLS.has(toolName)) {
    args.channel = filters.channel;
  }
  return args;
}
