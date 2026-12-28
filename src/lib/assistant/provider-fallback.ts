import { GroqRateLimitError } from "./groq-provider";

export type AssistantProvider = "groq" | "gemini";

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
): Promise<ProviderFallbackResult<T>> {
  try {
    return { completion: await groqRequest(), provider: "groq" };
  } catch (error) {
    if (!(error instanceof GroqRateLimitError) || !geminiRequest) {
      throw error;
    }

    try {
      return {
        completion: await geminiRequest(),
        provider: "gemini",
        groqRateLimitError: error,
      };
    } catch {
      throw error;
    }
  }
}
