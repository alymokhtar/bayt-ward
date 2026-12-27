export const MAX_ASSISTANT_TOOL_CALLS = 4;

export function getAllowedAssistantToolCallCount(
  requestedCount: number,
  completedCount: number,
  configuredLimit: number,
): number {
  if (
    !Number.isInteger(requestedCount) ||
    !Number.isInteger(completedCount) ||
    !Number.isInteger(configuredLimit) ||
    requestedCount < 0 ||
    completedCount < 0 ||
    configuredLimit < 0
  ) {
    return 0;
  }
  return Math.max(
    0,
    Math.min(
      requestedCount,
      MAX_ASSISTANT_TOOL_CALLS - completedCount,
      configuredLimit - completedCount,
    ),
  );
}
