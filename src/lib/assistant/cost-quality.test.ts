import assert from "node:assert/strict";
import test from "node:test";
import { canReportProfit, getCostQuality } from "./cost-quality";

test("profit is not treated as system-quality when any cost row is missing or invalid", () => {
  assert.equal(getCostQuality(0), "system");
  assert.equal(canReportProfit(0), true);
  assert.equal(getCostQuality(1), "unreliable");
  assert.equal(canReportProfit(1), false);
  assert.equal(getCostQuality(Number.NaN), "unreliable");
});
