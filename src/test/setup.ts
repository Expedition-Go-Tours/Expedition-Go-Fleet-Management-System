import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

// Route handlers call revalidateTag on writes; tests never have a Next request
// store, so stub the cache primitives here.
vi.mock("next/cache", () => ({
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
  unstable_cache: vi.fn((fn: unknown) => {
    const cached = fn as (...args: unknown[]) => Promise<unknown>;
    return async (...args: unknown[]) =>
      JSON.parse(JSON.stringify(await cached(...args))) as unknown;
  }),
}));

afterEach(() => {
  cleanup();
});
