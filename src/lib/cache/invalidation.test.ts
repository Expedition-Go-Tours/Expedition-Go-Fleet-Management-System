import { revalidateTag } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { invalidateTags, invalidateUserData } from "@/lib/cache/invalidation";
import { CACHE_TAGS } from "@/lib/cache/tags";

beforeEach(() => vi.mocked(revalidateTag).mockClear());

describe("cache invalidation", () => {
  it("uses stale-while-revalidate for ordinary fleet writes", () => {
    invalidateTags([CACHE_TAGS.fuel, CACHE_TAGS.dashboard]);

    expect(revalidateTag).toHaveBeenCalledWith(CACHE_TAGS.fuel, "max");
    expect(revalidateTag).toHaveBeenCalledWith(CACHE_TAGS.dashboard, "max");
  });

  it("expires identity data immediately and de-duplicates tags", () => {
    invalidateUserData();

    expect(revalidateTag).toHaveBeenCalledTimes(3);
    expect(revalidateTag).toHaveBeenCalledWith(CACHE_TAGS.users, { expire: 0 });
    expect(revalidateTag).toHaveBeenCalledWith(CACHE_TAGS.sessions, { expire: 0 });
  });
});
