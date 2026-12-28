import { AssistantPrivacyError, assertSafeProviderPayload, prepareResearchQuery } from "./privacy";
import { explicitlyRequestsWebSearch } from "./research-intent";
import type { TavilyConfig } from "./config";
import type { AssistantSource } from "./types";

const TAVILY_SEARCH_URL = "https://api.tavily.com/search";
const MAX_RESULTS = 4;
const MAX_TITLE_LENGTH = 160;
const MAX_URL_LENGTH = 500;
const MAX_SNIPPET_LENGTH = 280;

export interface TavilySearchResult {
  sources: AssistantSource[];
  context: string;
}

export type TavilySearchAttempt =
  | { status: "not_requested" | "disabled" | "rejected" }
  | { status: "completed"; result: TavilySearchResult };

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanSourceUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    url.search = "";
    url.hash = "";
    const cleanUrl = url.toString();
    return cleanUrl.length <= MAX_URL_LENGTH ? cleanUrl : "";
  } catch {
    return "";
  }
}

export function projectTavilyResults(payload: unknown): TavilySearchResult {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as Record<string, unknown>).results)) {
    throw new Error("TAVILY_INVALID_RESPONSE");
  }

  const results = (payload as { results: unknown[] }).results;
  const sources: AssistantSource[] = [];
  const excerpts: string[] = [];
  for (const rawResult of results.slice(0, MAX_RESULTS)) {
    if (!rawResult || typeof rawResult !== "object") continue;
    const result = rawResult as Record<string, unknown>;
    const title = cleanText(result.title, MAX_TITLE_LENGTH);
    const url = cleanSourceUrl(result.url);
    const content = cleanText(result.content, MAX_SNIPPET_LENGTH);
    if (!title || !url || !content) continue;

    try {
      assertSafeProviderPayload({ title, url, content });
    } catch (error) {
      if (error instanceof AssistantPrivacyError) continue;
      throw error;
    }

    sources.push({ title, url });
    excerpts.push(`العنوان: ${title}\nالرابط: ${url}\nالمقتطف: ${content}`);
  }

  return { sources, context: excerpts.join("\n\n") };
}

export async function searchTavily(
  config: TavilyConfig,
  query: string,
  options: { timeoutMs?: number; fetcher?: typeof fetch } = {},
): Promise<TavilySearchResult> {
  const safeQuery = prepareResearchQuery(query);
  if (!safeQuery) throw new Error("TAVILY_QUERY_REJECTED");
  assertSafeProviderPayload({ query: safeQuery });

  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new Error("INVALID_TAVILY_TIMEOUT");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(timeoutMs, 30_000));
  try {
    const response = await fetcher(TAVILY_SEARCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: config.apiKey,
        query: safeQuery,
        search_depth: "basic",
        max_results: MAX_RESULTS,
        include_answer: false,
        include_raw_content: false,
      }),
      signal: controller.signal,
      cache: "no-store",
    });
    if (!response.ok) throw new Error("TAVILY_UNAVAILABLE");

    let payload: unknown;
    try {
      payload = await response.json() as unknown;
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error("TAVILY_INVALID_RESPONSE");
      throw error;
    }
    return projectTavilyResults(payload);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("TAVILY_TIMEOUT");
    }
    if (error instanceof TypeError) {
      throw new Error("TAVILY_UNAVAILABLE");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function searchIfExplicitlyRequested(
  question: string,
  config: TavilyConfig | null,
  options: {
    timeoutMs?: number;
    searcher?: typeof searchTavily;
  } = {},
): Promise<TavilySearchAttempt> {
  if (!explicitlyRequestsWebSearch(question)) {
    return { status: "not_requested" };
  }
  if (!config) return { status: "disabled" };

  const query = prepareResearchQuery(question);
  if (!query) return { status: "rejected" };

  const searcher = options.searcher ?? searchTavily;
  return {
    status: "completed",
    result: await searcher(config, query, { timeoutMs: options.timeoutMs }),
  };
}
