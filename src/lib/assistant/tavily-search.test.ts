import assert from "node:assert/strict";
import test from "node:test";
import {
  projectTavilyResults,
  searchIfExplicitlyRequested,
  searchTavily,
} from "./tavily-search";

const config = { apiKey: "test-tavily-key" };

test("Tavily is called only for explicit, non-negated requests when configured", async () => {
  let searchCount = 0;
  const searcher: typeof searchTavily = async (_config, query) => {
    searchCount += 1;
    assert.match(query, /ابحث في الإنترنت/);
    return { sources: [{ title: "نتيجة", url: "https://example.com/" }], context: "مقتطف" };
  };

  const ordinary = await searchIfExplicitlyRequested(
    "ما أحدث اتجاهات تسويق الأزياء النسائية؟",
    config,
    { searcher },
  );
  const suggestion = await searchIfExplicitlyRequested(
    "اذكر 3 أفكار تسويقية للطرحات",
    config,
    { searcher },
  );
  const negated = await searchIfExplicitlyRequested(
    "لا تبحث في الإنترنت عن ذلك",
    config,
    { searcher },
  );
  const disabled = await searchIfExplicitlyRequested(
    "ابحث في الإنترنت عن أحدث اتجاهات الطرحات",
    null,
    { searcher },
  );

  assert.equal(ordinary.status, "not_requested");
  assert.equal(suggestion.status, "not_requested");
  assert.equal(negated.status, "not_requested");
  assert.equal(disabled.status, "disabled");
  assert.equal(searchCount, 0);

  const explicit = await searchIfExplicitlyRequested(
    "ابحث في الإنترنت عن أحدث اتجاهات الطرحات",
    config,
    { searcher },
  );
  assert.equal(explicit.status, "completed");
  assert.equal(searchCount, 1);
});

test("Tavily requests use basic depth, four results, and no generated answer or raw pages", async () => {
  let outgoingUrl = "";
  let outgoingBody: Record<string, unknown> | undefined;
  const fakeFetch: typeof fetch = async (input, init) => {
    outgoingUrl = String(input);
    outgoingBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      results: [{
        title: "دليل عام",
        url: "https://example.com/guide?tracking=1#section",
        content: "مقتطف عام من الصفحة",
      }],
    });
  };

  const result = await searchTavily(
    config,
    "ابحث في الإنترنت عن اتجاهات الأقمشة",
    { fetcher: fakeFetch },
  );

  assert.equal(outgoingUrl, "https://api.tavily.com/search");
  assert.equal(outgoingBody?.api_key, config.apiKey);
  assert.equal(outgoingBody?.search_depth, "basic");
  assert.equal(outgoingBody?.max_results, 4);
  assert.equal(outgoingBody?.include_answer, false);
  assert.equal(outgoingBody?.include_raw_content, false);
  assert.deepEqual(result.sources, [{ title: "دليل عام", url: "https://example.com/guide" }]);
  assert.match(result.context, /مقتطف عام من الصفحة/);
  assert.doesNotMatch(result.context, /tracking|section/);
});

test("Tavily results are capped, cleaned, and unsafe or non-HTTP results are dropped", () => {
  const result = projectTavilyResults({
    results: [
      {
        title: "<b>مقال مفيد</b>",
        url: "https://example.com/article",
        content: "<p>معلومة عامة</p> &amp; مقتطف",
      },
      {
        title: "نتيجة فيها بيانات شخصية",
        url: "https://example.com/customer",
        content: "اتصل بالعميل 01012345678",
      },
      {
        title: "رابط غير آمن",
        url: "javascript:alert(1)",
        content: "محتوى",
      },
      ...Array.from({ length: 5 }, (_, index) => ({
        title: `عنوان ${index}`,
        url: `https://example.com/${index}`,
        content: `مقتطف ${index}`,
      })),
    ],
  });

  assert.equal(result.sources.length, 2);
  assert.deepEqual(result.sources[0], {
    title: "مقال مفيد",
    url: "https://example.com/article",
  });
  assert.equal(result.sources[1].url, "https://example.com/0");
  assert.match(result.context, /معلومة عامة مقتطف/);
  assert.doesNotMatch(result.context, /<[^>]+>|01012345678|javascript:/);
});
