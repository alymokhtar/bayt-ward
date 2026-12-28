const ALLOWED_MODELS = new Set([
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
]);
const ALLOWED_GEMINI_MODELS = new Set(["gemini-3.5-flash-lite"]);

export interface GeminiConfig {
  apiKey: string;
  model: string;
}

export interface TavilyConfig {
  apiKey: string;
}

export function isAssistantEnabled(): boolean {
  return process.env.ASSISTANT_ENABLED?.trim().toLowerCase() === "true";
}

export function getAssistantConfig():
  | { enabled: true; apiKey: string; model: string }
  | { enabled: false; reason: "disabled" | "missing_configuration" | "unsupported_model" } {
  if (!isAssistantEnabled()) {
    return { enabled: false, reason: "disabled" };
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  const model = process.env.ASSISTANT_GROQ_MODEL?.trim();
  if (!apiKey || !model) {
    return { enabled: false, reason: "missing_configuration" };
  }

  if (!ALLOWED_MODELS.has(model)) {
    return { enabled: false, reason: "unsupported_model" };
  }

  return { enabled: true, apiKey, model };
}

export function getAssistantLimits() {
  const maxToolCalls = Number.parseInt(
    process.env.ASSISTANT_MAX_TOOL_CALLS ?? "8",
    10,
  );
  const maxCompletionTokens = Number.parseInt(
    process.env.ASSISTANT_MAX_COMPLETION_TOKENS ?? "2048",
    10,
  );
  const timeoutMs = Number.parseInt(
    process.env.ASSISTANT_TIMEOUT_MS ?? "45000",
    10,
  );

  return {
    maxToolCalls: Number.isFinite(maxToolCalls)
      ? Math.min(Math.max(maxToolCalls, 1), 20)
      : 8,
    maxCompletionTokens: Number.isFinite(maxCompletionTokens)
      ? Math.min(Math.max(maxCompletionTokens, 512), 8192)
      : 2048,
    timeoutMs: Number.isFinite(timeoutMs)
      ? Math.min(Math.max(timeoutMs, 10000), 90000)
      : 45000,
  };
}

export function getGeminiConfig(): GeminiConfig | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.ASSISTANT_GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  if (!ALLOWED_GEMINI_MODELS.has(model)) return null;
  return { apiKey, model };
}

export function getTavilyConfig(): TavilyConfig | null {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  return apiKey ? { apiKey } : null;
}
