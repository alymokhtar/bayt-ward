import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AssistantMarkdown,
  safeAssistantMarkdownUrl,
} from "./AssistantMarkdown";
import { cleanAnswer } from "../../lib/assistant/privacy";

function renderCleanAnswer(content: string): {
  cleaned: string;
  html: string;
} {
  const cleaned = cleanAnswer(content);
  return {
    cleaned,
    html: renderToStaticMarkup(createElement(AssistantMarkdown, { content: cleaned })),
  };
}

test("assistant Markdown renders headings, lists, and GFM tables inside an RTL layout", () => {
  const html = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: [
      "### ملخص",
      "",
      "- نقطة أولى",
      "- نقطة ثانية",
      "",
      "| البند | القيمة |",
      "| --- | ---: |",
      "| المبيعات | 120 |",
    ].join("\n"),
  }));

  assert.match(html, /dir="rtl"/);
  assert.match(html, /<h4[^>]*>ملخص<\/h4>/);
  assert.match(html, /<ul[^>]*>/);
  assert.match(html, /overflow-x-auto/);
  assert.match(html, /<table/);
  assert.match(html, /<th/);
  assert.match(html, /<td/);
});

test("raw HTML is ignored and cannot create executable or break elements", () => {
  const html = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: "آمن <br><script>alert(1)</script>",
  }));

  assert.doesNotMatch(html, /<br|<script|onerror=/i);
  assert.match(html, /alert\(1\)/);
});

test("Markdown links allow HTTP(S) and internal paths only", () => {
  assert.equal(safeAssistantMarkdownUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeAssistantMarkdownUrl("http://example.com"), "http://example.com/");
  assert.equal(safeAssistantMarkdownUrl("/assistant"), "/assistant");
  assert.equal(safeAssistantMarkdownUrl("#results"), "#results");
  assert.equal(safeAssistantMarkdownUrl("javascript:alert(1)"), undefined);
  assert.equal(safeAssistantMarkdownUrl("data:text/html,hi"), undefined);
  assert.equal(safeAssistantMarkdownUrl("//external.example/path"), undefined);

  const html = renderToStaticMarkup(createElement(AssistantMarkdown, {
    content: "[موقع آمن](https://example.com) · [رابط ممنوع](javascript:alert%281%29)",
  }));
  assert.match(html, /href="https:\/\/example\.com\/"/);
  assert.match(html, /rel="noopener noreferrer nofollow"/);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.match(html, /رابط ممنوع/);
});

test("cleanAnswer preserves LF Markdown blocks and numeric GFM table rows", () => {
  const { cleaned, html } = renderCleanAnswer([
    "ملخص المبيعات:",
    "### المقارنة 2026",
    "- الفترة الأولى",
    "- الفترة الثانية",
    "| الفترة | المبيعات |",
    "| --- | ---: |",
    "| مارس 2026 | 1200 |",
    "| أبريل 2026 | 900 |",
    "```ts",
    "const total = 1200",
    "```",
    "هذا ادعاء غير موثق بقيمة 777.",
    "الاستنتاج النوعي يبقى ظاهرًا.",
  ].join("\n"));

  assert.match(cleaned, /ملخص المبيعات:\n\n### المقارنة 2026/);
  assert.match(cleaned, /### المقارنة 2026\n\n- الفترة الأولى\n- الفترة الثانية/);
  assert.match(cleaned, /\| الفترة \| المبيعات \|\n\| --- \| ---: \|\n\| مارس 2026 \| 1200 \|\n\| أبريل 2026 \| 900 \|/);
  assert.doesNotMatch(cleaned, /777/);
  assert.match(html, /<h4[^>]*>المقارنة 2026<\/h4>/);
  assert.match(html, /<li[^>]*>الفترة الأولى<\/li>/);
  assert.match(html, /<table/);
  assert.match(html, /<td[^>]*>1200<\/td>/);
  assert.match(html, /<td[^>]*>900<\/td>/);
  assert.match(cleaned, /```ts\nconst total = 1200\n```/);
  assert.match(html, /<pre[^>]*dir="ltr"/);
  assert.match(html, /الاستنتاج النوعي يبقى ظاهرًا/);
});

test("cleanAnswer normalizes CRLF and inserts the separator before an adjacent table", () => {
  for (const ending of ["\r\n", "\r"]) {
    const { cleaned, html } = renderCleanAnswer([
      "المقارنة حسب الفترة:",
      "| الفترة | المبيعات |",
      "| --- | ---: |",
      "| مارس | 1200 |",
    ].join(ending));

    assert.match(cleaned, /^المقارنة حسب الفترة:\n\n\| الفترة \| المبيعات \|/);
    assert.doesNotMatch(cleaned, /\r/);
    assert.match(html, /<table/);
    assert.match(html, /<td[^>]*>1200<\/td>/);
  }
});
