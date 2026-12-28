import type { AssistantSource } from "./types";

export interface AssistantFunctionCall {
  id: string;
  name: string;
  arguments: string;
}

export interface AssistantProviderCompletion {
  content: string;
  toolCalls: AssistantFunctionCall[];
  sources: AssistantSource[];
  finishReason: string | null;
}

export interface AssistantToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AssistantProviderRequest {
  messages: Array<Record<string, unknown>>;
  tools?: AssistantToolDefinition[];
  timeoutMs?: number;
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

export function parseAssistantProviderCompletion(
  payload: unknown,
): AssistantProviderCompletion {
  if (!payload || typeof payload !== "object") {
    throw new Error("ASSISTANT_PROVIDER_INVALID_RESPONSE");
  }

  const choices = (payload as Record<string, unknown>).choices;
  const choice = Array.isArray(choices) ? choices[0] : undefined;
  if (!choice || typeof choice !== "object") {
    throw new Error("ASSISTANT_PROVIDER_INVALID_RESPONSE");
  }

  const choiceRecord = choice as Record<string, unknown>;
  const rawMessage = choiceRecord.message;
  if (!rawMessage || typeof rawMessage !== "object") {
    throw new Error("ASSISTANT_PROVIDER_INVALID_RESPONSE");
  }

  const message = rawMessage as Record<string, unknown>;
  const rawCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (rawCalls.length > 4) {
    throw new Error("ASSISTANT_PROVIDER_TOOL_CALL_LIMIT");
  }
  const toolCalls: AssistantFunctionCall[] = [];

  for (const rawCall of rawCalls) {
    if (!rawCall || typeof rawCall !== "object") {
      throw new Error("ASSISTANT_PROVIDER_INVALID_RESPONSE");
    }
    const call = rawCall as Record<string, unknown>;
    const fn = call.function;
    if (!fn || typeof fn !== "object") {
      throw new Error("ASSISTANT_PROVIDER_INVALID_RESPONSE");
    }
    const functionCall = fn as Record<string, unknown>;
    if (
      typeof call.id !== "string" ||
      call.id.length > 128 ||
      typeof functionCall.name !== "string" ||
      functionCall.name.length > 100 ||
      typeof functionCall.arguments !== "string"
    ) {
      throw new Error("ASSISTANT_PROVIDER_INVALID_RESPONSE");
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
