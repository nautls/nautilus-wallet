import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSeenFeatures, markFeaturesSeen, SEEN_FEATURES_KEY } from "./newFeatures";

const mocks = vi.hoisted(() => ({ store: {} as Record<string, unknown>, set: vi.fn() }));

vi.mock("webextension-polyfill", () => ({
  storage: {
    local: {
      get: async (key: string) => (key in mocks.store ? { [key]: mocks.store[key] } : {}),
      set: async (items: Record<string, unknown>) => {
        mocks.set(items);
        Object.assign(mocks.store, items);
      }
    }
  }
}));

beforeEach(() => {
  mocks.store = {};
  mocks.set.mockClear();
});

describe("seen features", () => {
  it("should read nothing as seen when nothing is stored", async () => {
    expect(await getSeenFeatures()).toEqual([]);
  });

  it("should ignore a malformed stored value", async () => {
    mocks.store[SEEN_FEATURES_KEY] = "swap";
    expect(await getSeenFeatures()).toEqual([]);

    mocks.store[SEEN_FEATURES_KEY] = ["swap", 1, null];
    expect(await getSeenFeatures()).toEqual(["swap"]);
  });

  it("should add features to the ones already seen", async () => {
    mocks.store[SEEN_FEATURES_KEY] = ["old"];
    await markFeaturesSeen(["swap", "old"]);
    expect(await getSeenFeatures()).toEqual(["old", "swap"]);
  });

  it("should not write when every feature was already seen", async () => {
    mocks.store[SEEN_FEATURES_KEY] = ["swap"];
    await markFeaturesSeen(["swap"]);
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
