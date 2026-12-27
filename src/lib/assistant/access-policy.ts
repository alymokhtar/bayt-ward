export function assertAssistantAdminAccess(
  user: { id: string; role: string; isActive: boolean } | null,
): { id: string } {
  if (!user?.isActive) {
    throw new Error("UNAUTHORIZED");
  }
  if (user.role !== "ADMIN") {
    throw new Error("FORBIDDEN");
  }
  return { id: user.id };
}
