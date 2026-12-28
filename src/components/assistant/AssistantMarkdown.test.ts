import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AssistantMarkdown,
  safeAssistantMarkdownUrl,
} from "./AssistantMarkdown";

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
