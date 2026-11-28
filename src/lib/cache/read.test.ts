import { describe, expect, it, vi } from "vitest";

import type { Vehicle } from "@/lib/domain/vehicle";

vi.mock(import("@/lib/repos/vehicles"), async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/repos/vehicles")>();
  const createdAt = new Date("2026-01-02T03:04:05.000Z");
  const vehicle: Vehicle = {
    id: "v1",
    regNumber: "TEST-1",
    make: "Test",
    model: "Model",
    year: 2026,
    type: "VAN",
    ownership: "COMPANY_OWNED",
    odometerKm: 0,
    status: "ACTIVE",
    createdAt,
    updatedAt: createdAt,
    createdBy: "test",
  };

  return {
    ...actual,
    listVehicles: vi.fn(async (): Promise<Vehicle[]> => [vehicle]),
  };
});

import { listVehicles } from "@/lib/cache/read";

describe("cached reads", () => {
  it("restores Date values after JSON cache serialization", async () => {
    const [vehicle] = await listVehicles();

    expect(vehicle.createdAt).toBeInstanceOf(Date);
    expect(vehicle.createdAt.getTime()).toBe(Date.parse("2026-01-02T03:04:05.000Z"));
  });
});
