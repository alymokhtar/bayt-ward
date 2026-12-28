import assert from "node:assert/strict";
import test from "node:test";
import { explicitlyRequestsWebSearch } from "./research-intent";

test("general requests for recent information do not trigger web search", () => {
  assert.equal(
    explicitlyRequestsWebSearch("ما أحدث اتجاهات تسويق الأزياء النسائية؟"),
    false,
  );
  assert.equal(
    explicitlyRequestsWebSearch("اذكر 3 أفكار تسويقية للطرحات"),
    false,
  );
});

test("explicit Arabic or English web-search requests trigger web search", () => {
  assert.equal(
    explicitlyRequestsWebSearch("ابحث في الإنترنت عن أحدث اتجاهات الطرحات"),
    true,
  );
  assert.equal(explicitlyRequestsWebSearch("بحث خارجي عن خامات الأقمشة"), true);
  assert.equal(explicitlyRequestsWebSearch("Search the web for fashion trends"), true);
});

test("a negated request to search the web does not trigger it", () => {
  assert.equal(explicitlyRequestsWebSearch("لا تبحث في الإنترنت عن ذلك"), false);
  assert.equal(explicitlyRequestsWebSearch("لا أريد البحث في الإنترنت"), false);
});
