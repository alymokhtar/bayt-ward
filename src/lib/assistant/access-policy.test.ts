import assert from "node:assert/strict";
import test from "node:test";
import { assertAssistantAdminAccess } from "./access-policy";

test("only an active ADMIN passes the assistant authorization policy", () => {
  assert.deepEqual(
    assertAssistantAdminAccess({ id: "synthetic-admin", role: "ADMIN", isActive: true }),
    { id: "synthetic-admin" },
  );
  for (const role of ["MANAGER", "CASHIER", "SELLER"]) {
    assert.throws(
      () => assertAssistantAdminAccess({
        id: "synthetic-user",
        role,
        isActive: true,
      }),
      { message: "FORBIDDEN" },
    );
  }
  assert.throws(
    () => assertAssistantAdminAccess({
      id: "synthetic-inactive-admin",
      role: "ADMIN",
      isActive: false,
    }),
    { message: "UNAUTHORIZED" },
  );
  assert.throws(
    () => assertAssistantAdminAccess(null),
    { message: "UNAUTHORIZED" },
  );
});
