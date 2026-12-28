import { assertSafeGroqRequest } from "./privacy";
import {
  parseAssistantProviderCompletion,
  type AssistantProviderCompletion,
  type AssistantProviderRequest,
  type AssistantToolDefinition,
} from "./provider-contract";
import type { GeminiConfig } from "./config";

const GEMINI_CHAT_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const GEMINI_MAX_OUTPUT_TOKENS = 2048;

export type GeminiFailureReason =
  | "invalid_argument"
  | "schema_error"
  | "tool_call_mismatch"
  | "unknown";

const GEMINI_FAILURE_REASONS = new Map<string, GeminiFailureReason>([
  ["INVALID_ARGUMENT", "invalid_argument"],
  ["SCHEMA_ERROR", "schema_error"],
  ["INVALID_SCHEMA", "schema_error"],
  ["TOOL_CALL_MISMATCH", "tool_call_mismatch"],
  ["FUNCTION_CALL_MISMATCH", "tool_call_mismatch"],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function getGeminiFailureReason(payload: unknown): GeminiFailureReason {
  if (!isRecord(payload) || !isRecord(payload.error)) return "unknown";

  const error = payload.error;
  const candidates: unknown[] = [error.reason, error.status];
  if (Array.isArray(error.details)) {
    for (const detail of error.details) {
      if (isRecord(detail)) candidates.push(detail.reason);
    }
  }

  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const reason = GEMINI_FAILURE_REASONS.get(candidate.toUpperCase());
    if (reason) return reason;
  }
  return "unknown";
}

export class GeminiProviderError extends Error {
  constructor(
    readonly code: string,
    readonly status: number | null,
    readonly reason: GeminiFailureReason = "unknown",
  ) {
    super(code);
    this.name = "GeminiProviderError";
  }
}

const GEMINI_SCHEMA_TYPES = new Set([
  "object",
  "array",
  "string",
  "integer",
  "number",
  "boolean",
]);

function normalizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!isRecord(schema) || typeof schema.type !== "string" || !GEMINI_SCHEMA_TYPES.has(schema.type)) {
    throw new GeminiProviderError("GEMINI_INVALID_TOOL_SCHEMA", null, "schema_error");
  }

  const normalized: Record<string, unknown> = { type: schema.type };
  if (typeof schema.description === "string") {
    normalized.description = schema.description;
  }
  if (Array.isArray(schema.required)) {
    if (!schema.required.every((item) => typeof item === "string")) {
      throw new GeminiProviderError("GEMINI_INVALID_TOOL_SCHEMA", null, "schema_error");
    }
    normalized.required = schema.required;
  }
  if (Array.isArray(schema.enum)) {
    if (!schema.enum.every((item) => typeof item === "string")) {
      throw new GeminiProviderError("GEMINI_INVALID_TOOL_SCHEMA", null, "schema_error");
    }
    normalized.enum = schema.enum;
  }
  if (schema.properties !== undefined) {
    if (!isRecord(schema.properties)) {
      throw new GeminiProviderError("GEMINI_INVALID_TOOL_SCHEMA", null, "schema_error");
    }
    normalized.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, propertySchema]) => [
        name,
        normalizeGeminiSchema(propertySchema),
      ]),
    );
  }
  if (schema.items !== undefined) {
    normalized.items = normalizeGeminiSchema(schema.items);
  }
  return normalized;
}

function normalizeGeminiTools(
  tools: AssistantToolDefinition[],
): AssistantToolDefinition[] {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.function.name,
      description: tool.function.description,
      parameters: normalizeGeminiSchema(tool.function.parameters),
    },
  }));
}

function normalizeToolMessages(
  messages: AssistantProviderRequest["messages"],
): AssistantProviderRequest["messages"] {
  const toolIds = new Map<string, { id: string; name: string }>();
  let nextToolId = 0;

  const normalized = messages.map((message) => {
    if (message.role === "assistant" && Array.isArray(message.tool_calls)) {
      const toolCalls = message.tool_calls.map((rawCall) => {
        if (!rawCall || typeof rawCall !== "object") {
          throw new GeminiProviderError("GEMINI_INVALID_TOOL_HISTORY", null);
        }
        const call = rawCall as Record<string, unknown>;
        const fn = call.function;
        if (
          typeof call.id !== "string" ||
          toolIds.has(call.id) ||
          call.type !== "function" ||
          !fn ||
          typeof fn !== "object"
        ) {
          throw new GeminiProviderError("GEMINI_INVALID_TOOL_HISTORY", null);
        }
        const functionCall = fn as Record<string, unknown>;
        if (
          typeof functionCall.name !== "string" ||
          typeof functionCall.arguments !== "string"
        ) {
          throw new GeminiProviderError("GEMINI_INVALID_TOOL_HISTORY", null);
        }
        const normalizedId = `gemini_tool_call_${++nextToolId}`;
        toolIds.set(call.id, { id: normalizedId, name: functionCall.name });
        return {
          id: normalizedId,
          type: "function",
          function: {
            name: functionCall.name,
            arguments: functionCall.arguments,
          },
        };
      });
      return {
        role: "assistant",
        content: typeof message.content === "string" && message.content
          ? message.content
          : null,
        tool_calls: toolCalls,
      };
    }

    if (message.role === "tool") {
      if (
        typeof message.tool_call_id !== "string" ||
        typeof message.name !== "string" ||
        typeof message.content !== "string"
      ) {
        throw new GeminiProviderError("GEMINI_INVALID_TOOL_HISTORY", null);
      }
      const toolCall = toolIds.get(message.tool_call_id);
      if (!toolCall || message.name !== toolCall.name) {
        throw new GeminiProviderError("GEMINI_INVALID_TOOL_HISTORY", null);
      }
      toolIds.delete(message.tool_call_id);
      return {
        role: "tool",
        tool_call_id: toolCall.id,
        name: toolCall.name,
        content: message.content,
      };
    }

    return message;
  });

  if (toolIds.size > 0) {
    throw new GeminiProviderError("GEMINI_INVALID_TOOL_HISTORY", null);
  }
  return normalized;
}

export async function sendGeminiRequest(
  config: GeminiConfig,
  options: AssistantProviderRequest,
  fetcher: typeof fetch = fetch,
): Promise<AssistantProviderCompletion> {
  const requestBody: Record<string, unknown> = {
    model: config.model,
    messages: normalizeToolMessages(options.messages),
    max_tokens: GEMINI_MAX_OUTPUT_TOKENS,
    temperature: 0.3,
    stream: false,
  };
  if (options.tools?.length) {
    requestBody.tools = normalizeGeminiTools(options.tools);
    requestBody.tool_choice = "auto";
  }
  assertSafeGroqRequest(requestBody);

  const requestedTimeout = options.timeoutMs ?? 45_000;
  if (!Number.isFinite(requestedTimeout) || requestedTimeout < 1) {
    throw new Error("INVALID_GEMINI_TIMEOUT");
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.min(requestedTimeout, 90_000),
  );
  try {
    const response = await fetcher(GEMINI_CHAT_URL, {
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
      const reason = response.status >= 400 && response.status < 500
        ? await response.json()
          .then(getGeminiFailureReason)
          .catch((): GeminiFailureReason => "unknown")
        : "unknown";
      throw new GeminiProviderError(
        response.status === 429
          ? "GEMINI_RATE_LIMITED"
          : response.status >= 500
            ? "GEMINI_UNAVAILABLE"
            : "GEMINI_REQUEST_REJECTED",
        response.status,
        reason,
      );
    }

    return parseAssistantProviderCompletion(await response.json());
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new GeminiProviderError("GEMINI_TIMEOUT", null);
    }
    if (error instanceof SyntaxError) {
      throw new GeminiProviderError("GEMINI_INVALID_RESPONSE", null);
    }
    if (error instanceof TypeError) {
      throw new GeminiProviderError("GEMINI_UNAVAILABLE", null);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
