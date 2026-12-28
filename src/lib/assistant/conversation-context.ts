import type { AssistantMessage } from "./types";

const MAX_PROVIDER_HISTORY_MESSAGES = 10;
const MAX_PROVIDER_HISTORY_CHARS = 12_000;

export function selectRecentAssistantMessages(
  messages: AssistantMessage[],
): AssistantMessage[] {
  const recent: AssistantMessage[] = [];
  let totalChars = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (recent.length >= MAX_PROVIDER_HISTORY_MESSAGES) break;
    if (recent.length > 0 && totalChars + message.content.length > MAX_PROVIDER_HISTORY_CHARS) break;
    recent.unshift(message);
    totalChars += message.content.length;
  }

  while (recent.length > 1 && recent[0].role !== "user") {
    recent.shift();
  }
  return recent;
}
