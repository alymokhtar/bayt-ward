import assert from "node:assert/strict";
import test from "node:test";
import {
  assertSafeProviderPayload,
  containsPersonalOrSecretInput,
  prepareResearchQuery,
  removeUnsupportedNumericSentences,
} from "./privacy";

test("personal identifiers and direct customer-detail requests are rejected", () => {
  assert.equal(containsPersonalOrSecretInput("اتصل بالعميل 01012345678"), true);
  assert.equal(containsPersonalOrSecretInput("رقم الهاتف ٠١٠١٢٣٤٥٦٧٨"), true);
  assert.equal(containsPersonalOrSecretInput("أرسل التقرير إلى user@example.com"), true);
  assert.equal(containsPersonalOrSecretInput("ما اسم العميل الذي اشترى؟"), true);
  assert.equal(containsPersonalOrSecretInput("معرّف السجل c12345678901234567890"), true);
  assert.equal(containsPersonalOrSecretInput("قارن إجمالي المبيعات هذا الشهر"), false);
});

test("external research excludes questions tied to internal business data", () => {
  assert.equal(prepareResearchQuery("أحدث اتجاهات الأزياء في مصر"), "أحدث اتجاهات الأزياء في مصر");
  assert.equal(prepareResearchQuery("قارن أحدث التوجهات بمبيعاتنا"), null);
  assert.equal(prepareResearchQuery("أحدث سعر شراء لدينا 500 جنيه"), null);
});

test("final provider payload guard rejects private field names and identifiers", () => {
  assert.throws(() =>
    assertSafeProviderPayload({
      messages: [{ role: "user", content: "اتصل على 01012345678" }],
    }),
  );
  assert.throws(() =>
    assertSafeProviderPayload({
      results: [{ customerName: "شخص" }],
    }),
  );
  assert.throws(() =>
    assertSafeProviderPayload({
      results: [{ productId: "identifier" }],
    }),
  );
  assert.throws(() =>
    assertSafeProviderPayload({
      results: [{ id: "identifier" }],
    }),
  );
  assert.doesNotThrow(() =>
    assertSafeProviderPayload({
      messages: [{ role: "user", content: "حلل اتجاه المبيعات" }],
      facts: [{ label: "إجمالي المبيعات", value: 1200 }],
    }),
  );
});

test("unverified numeric sentences are withheld from the generated answer", () => {
  assert.equal(
    removeUnsupportedNumericSentences("المبيعات تحسنت. الربح زاد 12%. يلزم مراجعة الخصومات."),
    "المبيعات تحسنت. يلزم مراجعة الخصومات.",
  );
});
