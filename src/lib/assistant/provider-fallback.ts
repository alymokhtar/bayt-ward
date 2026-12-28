import { GroqRateLimitError } from "./groq-provider";
import { GeminiProviderError } from "./gemini-provider";

export type AssistantProvider = "groq" | "gemini";
export type AssistantProviderPhase = "initial" | "tools";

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
): Promise<ProviderFallbackResult<T>> {
  try {
    return { completion: await groqRequest(), provider: "groq" };
  } catch (error) {
    if (!(error instanceof GroqRateLimitError) || !geminiRequest) {
      throw error;
    }

    return {
      completion: await runGeminiFallback(geminiRequest, error, phase),
      provider: "gemini",
      groqRateLimitError: error,
    };
  }
}

export async function runGeminiFallback<T>(
  geminiRequest: () => Promise<T>,
  groqRateLimitError: GroqRateLimitError,
  phase: AssistantProviderPhase,
): Promise<T> {
  try {
    return await geminiRequest();
  } catch (error) {
    const status = error instanceof GeminiProviderError ? error.status : null;
    const reason = error instanceof GeminiProviderError ? error.reason : "unknown";
    console.error("Assistant Gemini fallback failed", {
      reason,
      status,
      phase,
    });
    throw groqRateLimitError;
  }
}
