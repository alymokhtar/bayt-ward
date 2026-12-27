const ALLOWED_MODELS = new Set([
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
]);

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
    process.env.ASSISTANT_MAX_COMPLETION_TOKENS ?? "4096",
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
      : 4096,
    timeoutMs: Number.isFinite(timeoutMs)
      ? Math.min(Math.max(timeoutMs, 10000), 90000)
      : 45000,
  };
}

export function supportsBrowserSearch(model: string): boolean {
  return ALLOWED_MODELS.has(model);
}
