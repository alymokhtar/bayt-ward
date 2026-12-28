import {
  getAssistantConfig,
  getAssistantLimits,
  supportsBrowserSearch,
} from "./config";
import { assertSafeGroqRequest } from "./privacy";
import type { AssistantSource } from "./types";

const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_TOOL_CALLS_PER_RESPONSE = 4;
const MAX_RATE_LIMIT_BODY_BYTES = 8192;
const MAX_RATE_LIMIT_RETRY_SECONDS = 5;

const RATE_LIMIT_HEADER_NAMES = [
  "x-ratelimit-limit-requests",
  "x-ratelimit-remaining-requests",
  "x-ratelimit-reset-requests",
  "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-tokens",
  "x-ratelimit-reset-tokens",
] as const;

export type GroqRateLimitCategory = "rate_limit" | "quota_exceeded";

export class GroqRateLimitError extends Error {
  readonly category: GroqRateLimitCategory;
  readonly retryAfterSeconds: number | null;
  readonly rateLimitHeaders: Record<string, string>;
  readonly classificationAvailable: boolean;

  constructor(options: {
    category: GroqRateLimitCategory;
    retryAfterSeconds: number | null;
    rateLimitHeaders: Record<string, string>;
    classificationAvailable: boolean;
  }) {
    super("GROQ_RATE_LIMITED");
    this.name = "GroqRateLimitError";
    this.category = options.category;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.rateLimitHeaders = options.rateLimitHeaders;
    this.classificationAvailable = options.classificationAvailable;
  }
}

export interface GroqFunctionCall {
  id: string;
  name: string;
  arguments: string;
}

export interface GroqCompletion {
  content: string;
  toolCalls: GroqFunctionCall[];
  sources: AssistantSource[];
  finishReason: string | null;
}

interface GroqToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

function readSources(message: Record<string, unknown>): AssistantSource[] {
  const sources = new Map<string, AssistantSource>();
  const annotations = Array.isArray(message.annotations)
    ? message.annotations
    : [];

  for (const annotation of annotations) {
    if (!annotation || typeof annotation !== "object") continue;
    const citation = (annotation as Record<string, unknown>).url_citation;
    if (!citation || typeof citation !== "object") continue;
    const item = citation as Record<string, unknown>;
    if (
      typeof item.url === "string" &&
      typeof item.title === "string" &&
      /^https?:\/\//i.test(item.url)
    ) {
      sources.set(item.url, { title: item.title, url: item.url });
    }
  }

  const content = typeof message.content === "string" ? message.content : "";
  for (const match of content.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    sources.set(match[2], { title: match[1], url: match[2] });
  }

  return [...sources.values()].slice(0, 8);
}

function parseCompletion(payload: unknown): GroqCompletion {
  if (!payload || typeof payload !== "object") {
    throw new Error("GROQ_INVALID_RESPONSE");
  }

  const choices = (payload as Record<string, unknown>).choices;
  const choice = Array.isArray(choices) ? choices[0] : undefined;
  if (!choice || typeof choice !== "object") {
    throw new Error("GROQ_INVALID_RESPONSE");
  }

  const choiceRecord = choice as Record<string, unknown>;
  const rawMessage = choiceRecord.message;
  if (!rawMessage || typeof rawMessage !== "object") {
    throw new Error("GROQ_INVALID_RESPONSE");
  }

  const message = rawMessage as Record<string, unknown>;
  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (rawCalls.length > MAX_TOOL_CALLS_PER_RESPONSE) {
    throw new Error("GROQ_TOOL_CALL_LIMIT");
  }
  const toolCalls: GroqFunctionCall[] = [];

  for (const rawCall of rawCalls) {
    if (!rawCall || typeof rawCall !== "object") {
      throw new Error("GROQ_INVALID_RESPONSE");
    }
    const call = rawCall as Record<string, unknown>;
    const fn = call.function;
    if (!fn || typeof fn !== "object") {
      throw new Error("GROQ_INVALID_RESPONSE");
    }
    const functionCall = fn as Record<string, unknown>;
    if (
      typeof call.id !== "string" ||
      call.id.length > 128 ||
      typeof functionCall.name !== "string" ||
      functionCall.name.length > 100 ||
      typeof functionCall.arguments !== "string"
    ) {
      throw new Error("GROQ_INVALID_RESPONSE");
    }
    toolCalls.push({
      id: call.id,
      name: functionCall.name,
      arguments: functionCall.arguments,
    });
  }

  return {
    content: typeof message.content === "string" ? message.content : "",
    toolCalls,
    sources: readSources(message),
    finishReason:
      typeof choiceRecord.finish_reason === "string"
        ? choiceRecord.finish_reason
        : null,
  };
}

async function readLimitedErrorBody(response: Response): Promise<string> {
  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (totalBytes < MAX_RATE_LIMIT_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = MAX_RATE_LIMIT_BODY_BYTES - totalBytes;
      const chunk = value.subarray(0, remaining);
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
      if (chunk.byteLength < value.byteLength) {
        await reader.cancel();
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function getErrorDetails(body: string): { code: string; type: string; message: string } {
  let payload: unknown;
  try {
    payload = JSON.parse(body) as unknown;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { code: "", type: "", message: body };
  }

  if (!payload || typeof payload !== "object") {
    return { code: "", type: "", message: "" };
  }
  const record = payload as Record<string, unknown>;
  const rawError = record.error && typeof record.error === "object"
    ? record.error as Record<string, unknown>
    : record;
  return {
    code: typeof rawError.code === "string" ? rawError.code.slice(0, 200) : "",
    type: typeof rawError.type === "string" ? rawError.type.slice(0, 200) : "",
    message: typeof rawError.message === "string" ? rawError.message.slice(0, 2000) : "",
  };
}

function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);

  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - now) / 1000)) : null;
}

function readRateLimitHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of RATE_LIMIT_HEADER_NAMES) {
    const value = headers.get(name);
    if (value) result[name] = value.slice(0, 64);
  }
  return result;
}

function classifyRateLimit(details: ReturnType<typeof getErrorDetails>): GroqRateLimitCategory {
  const description = `${details.code} ${details.type} ${details.message}`;
  return /\b(?:tpd|daily|per[\s_-]+day|quota|credits?|billing|day limit)\b/i.test(description)
    ? "quota_exceeded"
    : "rate_limit";
}

function canClassifyRateLimit(details: ReturnType<typeof getErrorDetails>): boolean {
  const description = `${details.code} ${details.type} ${details.message}`;
  return /\b(?:tpd|daily|per[\s_-]+day|quota|credits?|billing|day limit|rpm|tpm|per[\s_-]+minute)\b|rate[_ -]?limit(?:[_ -]exceeded)?/i.test(description);
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function callGroq(options: {
  messages: Array<Record<string, unknown>>;
  tools?: GroqToolDefinition[];
  browserSearch?: boolean;
  timeoutMs?: number;
}): Promise<GroqCompletion> {
  const config = getAssistantConfig();
  if (!config.enabled) {
    throw new Error("ASSISTANT_NOT_CONFIGURED");
  }
  return sendGroqRequest(config, options);
}

export async function sendGroqRequest(
  config: { apiKey: string; model: string },
  options: {
    messages: Array<Record<string, unknown>>;
    tools?: GroqToolDefinition[];
    browserSearch?: boolean;
    timeoutMs?: number;
  },
  fetcher: typeof fetch = fetch,
): Promise<GroqCompletion> {
  if (options.browserSearch && !supportsBrowserSearch(config.model)) {
    throw new Error("GROQ_SEARCH_UNSUPPORTED");
  }

  const requestBody: Record<string, unknown> = {
    model: config.model,
    messages: options.messages,
    max_completion_tokens: getAssistantLimits().maxCompletionTokens,
    temperature: 0.3,
    stream: false,
  };

  if (options.browserSearch) {
    requestBody.tools = [{ type: "browser_search" }];
    requestBody.tool_choice = "required";
  } else if (options.tools?.length) {
    requestBody.tools = options.tools;
    requestBody.tool_choice = "auto";
  }

  assertSafeGroqRequest(requestBody);
  const requestedTimeout = options.timeoutMs ?? getAssistantLimits().timeoutMs;
  if (!Number.isFinite(requestedTimeout) || requestedTimeout < 1) {
    throw new Error("INVALID_GROQ_TIMEOUT");
  }

  const deadline = Date.now() + Math.min(requestedTimeout, 90_000);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("GROQ_TIMEOUT");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), remaining);
    try {
      const response = await fetcher(GROQ_CHAT_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
        cache: "no-store",
      });

      if (!response.ok) {
        if (response.status === 429) {
          let body = "";
          let classificationAvailable = true;
          try {
            body = await readLimitedErrorBody(response);
          } catch {
            classificationAvailable = false;
          }
          const details = getErrorDetails(body);
          const rateLimitError = new GroqRateLimitError({
            category: classifyRateLimit(details),
            retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
            rateLimitHeaders: readRateLimitHeaders(response.headers),
            classificationAvailable: classificationAvailable &&
              canClassifyRateLimit(details),
          });
          throw rateLimitError;
        }
        throw new Error(response.status >= 500 ? "GROQ_UNAVAILABLE" : "GROQ_REQUEST_REJECTED");
      }

      return parseCompletion(await response.json());
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("GROQ_TIMEOUT");
      }
      if (
        attempt === 0 &&
        error instanceof GroqRateLimitError &&
        error.classificationAvailable &&
        error.category === "rate_limit" &&
        error.retryAfterSeconds !== null &&
        error.retryAfterSeconds <= MAX_RATE_LIMIT_RETRY_SECONDS
      ) {
        const delayMs = error.retryAfterSeconds * 1000;
        if (Date.now() + delayMs < deadline) {
          clearTimeout(timeout);
          await wait(delayMs);
          continue;
        }
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error("GROQ_UNAVAILABLE");
}

