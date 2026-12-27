import {
  getAssistantConfig,
  getAssistantLimits,
  supportsBrowserSearch,
} from "./config";
import { assertSafeGroqRequest } from "./privacy";
import type { AssistantSource } from "./types";

const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_TOOL_CALLS_PER_RESPONSE = 4;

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

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.min(requestedTimeout, 90_000),
  );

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
      const error = new Error(
        response.status === 429
          ? "GROQ_RATE_LIMITED"
          : response.status >= 500
            ? "GROQ_UNAVAILABLE"
            : "GROQ_REQUEST_REJECTED",
      );
      Object.assign(error, {
        retryAfter: response.headers.get("retry-after"),
        status: response.status,
      });
      throw error;
    }

    return parseCompletion(await response.json());
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("GROQ_TIMEOUT");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

