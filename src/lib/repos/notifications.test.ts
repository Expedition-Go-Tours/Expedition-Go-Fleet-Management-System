import { beforeEach, describe, expect, it, vi } from "vitest";

const firestore = vi.hoisted(() => ({
  collection: vi.fn(),
  where: vi.fn(),
  limit: vi.fn(),
  get: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => ({ collection: firestore.collection }),
}));

import { listNotifications } from "@/lib/repos/notifications";

function doc(id: string, recipientRole: string, createdAt: Date) {
  return { id, data: () => ({ recipientRole, createdAt }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  firestore.collection.mockReturnValue({ where: firestore.where });
  firestore.where.mockReturnValue({ limit: firestore.limit });
  firestore.limit.mockReturnValue({ get: firestore.get });
  firestore.get.mockResolvedValue({ docs: [] });
});

describe("listNotifications — recipientRoles", () => {
  it("uses one `in` query for all roles and de-duplicates by id", async () => {
    firestore.get.mockResolvedValueOnce({
      docs: [
        doc("n-1", "ADMIN", new Date("2026-01-02")),
        doc("n-1", "OPERATIONS", new Date("2026-01-02")),
      ],
    });

    const list = await listNotifications({ recipientRoles: ["ADMIN", "OPERATIONS"] });

    expect(firestore.where).toHaveBeenCalledTimes(1);
    expect(firestore.where).toHaveBeenCalledWith("recipientRole", "in", ["ADMIN", "OPERATIONS"]);
    expect(firestore.get).toHaveBeenCalledTimes(1);
    expect(list.map((n) => n.id)).toEqual(["n-1"]);
  });

  it("returns nothing without querying when the role set is empty", async () => {
    const list = await listNotifications({ recipientRoles: [] });

    expect(list).toEqual([]);
    expect(firestore.get).not.toHaveBeenCalled();
  });

  it("chunks more than 10 roles and merges results newest-first", async () => {
    const roles = Array.from({ length: 12 }, (_, i) => `ROLE_${i}`);
    firestore.get
      .mockResolvedValueOnce({ docs: [doc("n-old", roles[0]!, new Date("2026-01-01"))] })
      .mockResolvedValueOnce({ docs: [doc("n-new", roles[11]!, new Date("2026-01-02"))] });

    const list = await listNotifications({ recipientRoles: roles });

    expect(firestore.where).toHaveBeenCalledTimes(2);
    expect(firestore.where.mock.calls[0]?.[2]).toHaveLength(10);
    expect(firestore.where.mock.calls[1]?.[2]).toHaveLength(2);
    expect(list.map((n) => n.id)).toEqual(["n-new", "n-old"]);
  });
});
