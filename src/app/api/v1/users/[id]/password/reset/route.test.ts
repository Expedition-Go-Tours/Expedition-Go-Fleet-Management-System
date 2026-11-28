import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  clientAddress: vi.fn(() => "198.51.100.1"),
  assertCsrfAndOrigin: vi.fn(async () => {}),
  requireAuthContext: vi.fn(async () => ({ user: { id: "admin_1" } })),
  requirePermission: vi.fn(),
  generateTempPassword: vi.fn(() => "TempPass123!Abc"),
  getUserById: vi.fn(),
  updateUser: vi.fn(async () => {}),
  updateDoc: vi.fn(async () => {}),
  revokeSessionsForUser: vi.fn(async () => 2),
  writeAuditEvent: vi.fn(async (event: Record<string, unknown>) => event),
}));

vi.mock("@/lib/api/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
  clientAddress: mocks.clientAddress,
  RATE_LIMITS: { invite: { limit: 10, windowMs: 60_000 } },
}));

vi.mock("@/lib/auth/guards", () => ({
  assertCsrfAndOrigin: mocks.assertCsrfAndOrigin,
  requireAuthContext: mocks.requireAuthContext,
  requirePermission: mocks.requirePermission,
}));

vi.mock("@/lib/auth/passwords", () => ({ generateTempPassword: mocks.generateTempPassword }));
vi.mock("@/lib/auth/types", () => ({ toPublicUser: (user: unknown) => user }));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminAuth: () => ({ updateUser: mocks.updateUser }),
  getAdminDb: () => ({ collection: () => ({ doc: () => ({ update: mocks.updateDoc }) }) }),
}));

vi.mock("@/lib/repos/audit", () => ({
  AUDIT_EVENTS: { PASSWORD_RESET: "user.password.reset" },
  writeAuditEvent: mocks.writeAuditEvent,
}));

vi.mock("@/lib/repos/sessions", () => ({ revokeSessionsForUser: mocks.revokeSessionsForUser }));
vi.mock("@/lib/repos/users", () => ({ getUserById: mocks.getUserById }));

import { POST } from "@/app/api/v1/users/[id]/password/reset/route";

const target = {
  id: "user_2",
  name: "Ama Mensah",
  email: "ama@example.com",
  phone: null,
  firebaseUid: "uid_2",
  status: "ACTIVE",
  roles: ["DRIVER"],
  mustChangePassword: false,
};

function call(id = "user_2") {
  return POST({ headers: new Headers() } as never, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserById.mockResolvedValue(target);
});

describe("POST /api/v1/users/[id]/password/reset", () => {
  it("issues a one-time password, forces a change and revokes sessions", async () => {
    const res = await call();
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.tempPassword).toBe("TempPass123!Abc");
    expect(body.user.mustChangePassword).toBe(true);
    expect(mocks.updateUser).toHaveBeenCalledWith("uid_2", { password: "TempPass123!Abc" });
    expect(mocks.updateDoc).toHaveBeenCalled();
    expect(mocks.revokeSessionsForUser).toHaveBeenCalledWith("user_2", "password reset by admin");

    const audit = mocks.writeAuditEvent.mock.calls[0]![0];
    expect(audit.eventType).toBe("user.password.reset");
    expect(JSON.stringify(audit)).not.toContain("TempPass123!Abc");
  });

  it("refuses to reset a disabled account", async () => {
    mocks.getUserById.mockResolvedValue({ ...target, status: "DISABLED" });

    const res = await call();

    expect(res.status).toBe(400);
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.writeAuditEvent).not.toHaveBeenCalled();
  });
});
