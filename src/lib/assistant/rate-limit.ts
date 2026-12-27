interface WindowEntry {
  startedAt: number;
  count: number;
  active: number;
}

const WINDOWS = new Map<string, WindowEntry>();
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const MAX_CONCURRENT_REQUESTS = 4;

export class AssistantRateLimitError extends Error {
  constructor() {
    super("ASSISTANT_RATE_LIMITED");
    this.name = "AssistantRateLimitError";
  }
}

export async function withAssistantLocalLimit<T>(
  userId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  let entry = WINDOWS.get(userId);
  if (!entry || now - entry.startedAt >= WINDOW_MS) {
    entry = { startedAt: now, count: 0, active: 0 };
    WINDOWS.set(userId, entry);
  }

  if (entry.count >= MAX_REQUESTS_PER_WINDOW || entry.active >= MAX_CONCURRENT_REQUESTS) {
    throw new AssistantRateLimitError();
  }

  entry.count += 1;
  entry.active += 1;
  try {
    return await operation();
  } finally {
    entry.active = Math.max(0, entry.active - 1);
  }
}
