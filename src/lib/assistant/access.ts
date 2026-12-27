import "server-only";

import { resolveSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assertAssistantAdminAccess } from "./access-policy";

export async function requireAssistantAdmin(): Promise<{ id: string }> {
  const session = await resolveSession();
  if (!session) {
    throw new Error("UNAUTHORIZED");
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.id },
    select: { id: true, role: true, isActive: true },
  });
  return assertAssistantAdminAccess(currentUser);
}
