export type AssistantRole = "user" | "assistant";
export type AssistantChannel = "ALL" | "POS" | "ONLINE";
export type AssistantFactQuality = "system" | "estimate" | "unreliable";
export type AssistantToolName =
  | "get_sales_summary"
  | "get_profit_summary"
  | "get_inventory_status"
  | "get_top_products"
  | "get_sales_by_channel"
  | "get_expenses_and_returns"
  | "get_category_performance"
  | "analyze_product_sales"
  | "forecast_sales"
  | "simulate_price_change"
  | "suggest_purchase_coverage"
  | "get_purchase_summary"
  | "get_loyalty_summary";

export interface AssistantFilters {
  from?: string;
  to?: string;
  channel: AssistantChannel;
}

export interface AssistantMessage {
  role: AssistantRole;
  content: string;
}

export interface AssistantFact {
  id: string;
  label: string;
  value: number | string | null;
  unit?: string;
  period?: string;
  source: string;
  quality?: AssistantFactQuality;
}

export interface AssistantSource {
  title: string;
  url: string;
}

export interface AssistantToolResult {
  summary: string;
  facts: AssistantFact[];
  details?: Array<Record<string, string | number | null>>;
  warnings?: string[];
}

export interface AssistantTable {
  title: string;
  rows: Array<Record<string, string | number | null>>;
}

export interface AssistantReply {
  answer: string;
  facts: AssistantFact[];
  tables: AssistantTable[];
  warnings: string[];
  sources: AssistantSource[];
  provider: "groq" | "gemini";
  researchPerformed: boolean;
}
