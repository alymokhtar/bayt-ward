import assert from "node:assert/strict";
import test from "node:test";
import { applyAssistantFilters } from "./tool-filters";

test("selected dates and channel override model-selected tool arguments", () => {
  assert.deepEqual(
    applyAssistantFilters(
      "get_top_products",
      { from: "2025-01-01", to: "2025-01-31", channel: "POS", limit: 5 },
      { from: "2026-03-01", to: "2026-03-31", channel: "ONLINE" },
    ),
    { from: "2026-03-01", to: "2026-03-31", channel: "ONLINE", limit: 5 },
  );
});

test("an omitted date filter does not let the model narrow the selected all-channel filter", () => {
  assert.deepEqual(
    applyAssistantFilters(
      "get_sales_summary",
      { from: "2026-01-01", channel: "POS" },
      { channel: "ALL" },
    ),
    { from: "2026-01-01", channel: "ALL" },
  );
});
