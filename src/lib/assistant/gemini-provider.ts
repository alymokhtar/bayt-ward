import { assertSafeGroqRequest } from "./privacy";
import {
  parseAssistantProviderCompletion,
  type AssistantProviderCompletion,
  type AssistantProviderRequest,
} from "./provider-contract";
import type { GeminiConfig } from "./config";

const GEMINI_CHAT_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const GEMINI_MAX_OUTPUT_TOKENS = 2048;

export async function sendGeminiRequest(
  config: GeminiConfig,
  options: AssistantProviderRequest,
  fetcher: typeof fetch = fetch,
): Promise<AssistantProviderCompletion> {
  const requestBody: Record<string, unknown> = {
    model: config.model,
    messages: options.messages,
    max_tokens: GEMINI_MAX_OUTPUT_TOKENS,
    temperature: 0.3,
    stream: false,
  };
  if (options.tools?.length) {
    requestBody.tools = options.tools;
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
      throw new Error(
        response.status === 429
          ? "GEMINI_RATE_LIMITED"
          : response.status >= 500
            ? "GEMINI_UNAVAILABLE"
            : "GEMINI_REQUEST_REJECTED",
      );
    }

    return parseAssistantProviderCompletion(await response.json());
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("GEMINI_TIMEOUT");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
