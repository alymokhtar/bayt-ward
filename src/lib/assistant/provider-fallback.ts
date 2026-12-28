import { GroqRateLimitError } from "./groq-provider";
import { GeminiProviderError } from "./gemini-provider";
import type { AssistantProviderRequest } from "./provider-contract";

export type AssistantProvider = "groq" | "gemini";
export type AssistantProviderPhase = "initial" | "tools";

export const TOOLLESS_ADVISORY_NOTICE =
  "تنبيه: هذه إجابة استرشادية ولا تعتمد على استعلام حي للأدوات.";
const TOOLLESS_ADVISORY =
  `${TOOLLESS_ADVISORY_NOTICE} لا تدّعِ التحقق من بيانات المبيعات أو المخزون الحالية. سيضيف الخادم التنبيه إلى بداية الإجابة، فلا تكرره.`;

export function createToollessAdvisoryRequest(
  request: AssistantProviderRequest,
): AssistantProviderRequest {
  const messages = request.messages.flatMap((message) => {
    if (message.role === "tool" || message.role === "assistant") return [];
    return [message];
  });
  const systemIndex = messages.findIndex((message) => message.role === "system");
  if (systemIndex >= 0) {
    const systemMessage = messages[systemIndex];
    const content = typeof systemMessage.content === "string"
      ? systemMessage.content
      : "";
    messages[systemIndex] = {
      ...systemMessage,
      content: `${content}\n\n${TOOLLESS_ADVISORY}`,
    };
  } else {
    messages.unshift({ role: "system", content: TOOLLESS_ADVISORY });
  }
  return {
    messages,
    timeoutMs: request.timeoutMs,
  };
}

export type ProviderFallbackResult<T> =
  | { completion: T; provider: "groq" }
  | {
      completion: T;
      provider: "gemini";
      groqRateLimitError: GroqRateLimitError;
    };

export async function requestWithGeminiFallback<T>(
  groqRequest: () => Promise<T>,
  geminiRequest: (() => Promise<T>) | null,
  phase: AssistantProviderPhase,
  toollessGeminiRequest: (() => Promise<T>) | null = null,
): Promise<ProviderFallbackResult<T>> {
  try {
    return { completion: await groqRequest(), provider: "groq" };
  } catch (error) {
    if (!(error instanceof GroqRateLimitError) || !geminiRequest) {
      throw error;
    }

    return {
      completion: await runGeminiFallback(
        geminiRequest,
        error,
        phase,
        toollessGeminiRequest,
      ),
      provider: "gemini",
      groqRateLimitError: error,
    };
  }
}

export async function runGeminiFallback<T>(
  geminiRequest: () => Promise<T>,
  groqRateLimitError: GroqRateLimitError,
  phase: AssistantProviderPhase,
  toollessGeminiRequest: (() => Promise<T>) | null = null,
): Promise<T> {
  try {
    return await geminiRequest();
  } catch (error) {
    if (
      phase === "tools" &&
      error instanceof GeminiProviderError &&
      error.status === 400 &&
      toollessGeminiRequest
    ) {
      try {
        return await toollessGeminiRequest();
      } catch (retryError) {
        logGeminiFallbackFailure(retryError, phase);
        throw groqRateLimitError;
      }
    }
    logGeminiFallbackFailure(error, phase);
    throw groqRateLimitError;
  }
}

function logGeminiFallbackFailure(
  error: unknown,
  phase: AssistantProviderPhase,
): void {
  const status = error instanceof GeminiProviderError ? error.status : null;
  const reason = error instanceof GeminiProviderError ? error.reason : "unknown";
  console.error("Assistant Gemini fallback failed", {
    reason,
    status,
    phase,
  });
}
