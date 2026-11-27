import { describe, expect, it } from "vitest";

import { groupByVehicleId } from "@/lib/dashboard/control-centre";

describe("groupByVehicleId — fleet-wide query grouping", () => {
  it("groups rows by vehicle and preserves their order within each group", () => {
    const rows = [
      { vehicleId: "v-1", id: "a" },
      { vehicleId: "v-2", id: "b" },
      { vehicleId: "v-1", id: "c" },
    ];

    const grouped = groupByVehicleId(rows);

    expect([...grouped.keys()]).toEqual(["v-1", "v-2"]);
    expect(grouped.get("v-1")?.map((row) => row.id)).toEqual(["a", "c"]);
    expect(grouped.get("v-2")?.map((row) => row.id)).toEqual(["b"]);
    expect(grouped.get("missing")).toBeUndefined();
  });

  it("does not mutate the input array", () => {
    const rows = [{ vehicleId: "v-1", id: "a" }];
    const snapshot = [...rows];

    groupByVehicleId(rows);

    expect(rows).toEqual(snapshot);
  });
});
