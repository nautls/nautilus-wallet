import { reactive, ref, watch } from "vue";
import { ensureUTxOBigInt } from "@fleet-sdk/common";
import type { BoxView, ConfirmedBox, SubscriptionState } from "@hergmes/sdk";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERGODEX_POOL_TEMPLATE, LITHOS_POOL_TEMPLATE } from "@/chains/ergo/dexPools";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { IAssetInfo } from "@/types/database";
import { AssetType } from "@/types/internal";
import { useAssetsStore } from "./assetsStore";

const mocks = vi.hoisted(() => ({
  getAssetsMetadata: vi.fn(),
  getAnyOf: vi.fn(),
  bulkPut: vi.fn(),
  stored: new Map<string, unknown>(),
  listeners: new Map<string, (state: Partial<SubscriptionState>) => void>()
}));

vi.mock("./appStore", () => ({
  useAppStore: () =>
    reactive({ settings: { conversionCurrency: "usd", blacklistedTokensLists: [] } })
}));
// loaded on the next tick, as from storage
vi.mock("@/composables/useWebExtStorage", () => ({
  useWebExtStorage: (key: string, defaults: object) => {
    const value = ref(defaults);
    queueMicrotask(() => (value.value = mocks.stored.get(key) ?? { ...defaults }));
    return value;
  }
}));
vi.mock("./relayStore", () => ({
  useRelayStore: () =>
    reactive({
      relay: { tip: { height: 100 } },
      follow: (
        key: { template: string },
        listener: (state: Partial<SubscriptionState>) => void
      ) => {
        mocks.listeners.set(key.template, listener);
        return () => mocks.listeners.delete(key.template);
      }
    })
}));
vi.mock("@/chains/ergo/services/coinGeckoService", () => ({
  coinGeckoService: { getPrice: async () => 2 }
}));
vi.mock("@/chains/ergo/services/tokenBlacklistService", () => ({
  ergoTokenBlacklistService: { fetch: async () => undefined }
}));
vi.mock("@/chains/ergo/services/hergmesService", () => ({
  getAssetsMetadata: mocks.getAssetsMetadata
}));
vi.mock("@/database/assetInfoDbService", () => ({
  assetInfoDbService: { getAnyOf: mocks.getAnyOf, bulkPut: mocks.bulkPut }
}));

const tokenA: IAssetInfo = {
  id: "a",
  mintingBoxId: "",
  type: AssetType.Unknown,
  name: "A",
  decimals: 2
};

describe("loadMetadata", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    mocks.getAssetsMetadata.mockReset();
    mocks.getAnyOf.mockReset().mockResolvedValue([]);
    mocks.bulkPut.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => vi.useRealTimers());

  it("stores what the relay knows and keeps the rest as unknown in memory", async () => {
    mocks.getAssetsMetadata.mockResolvedValue([tokenA]);
    const assets = useAssetsStore();

    await assets.loadMetadata(["a", "b"]);

    expect(assets.metadata.get("a")).toEqual(expect.objectContaining({ name: "A", decimals: 2 }));
    expect(assets.metadata.get("b")).toBeDefined();
    expect(mocks.bulkPut).toHaveBeenCalledWith([tokenA]);
  });

  it("keeps tokens unknown in memory when the relay knows none of them", async () => {
    mocks.getAssetsMetadata.mockResolvedValue([]);
    const assets = useAssetsStore();

    await assets.loadMetadata(["a"]);

    expect(assets.metadata.get("a")).toBeDefined();
    expect(assets.unavailable.has("a")).toBe(false);
    expect(mocks.bulkPut).not.toHaveBeenCalled();
  });

  it("tries again later when the relay can't be asked", async () => {
    mocks.getAssetsMetadata.mockResolvedValueOnce(undefined).mockResolvedValueOnce([tokenA]);
    const assets = useAssetsStore();

    await assets.loadMetadata(["a"]);
    expect(assets.metadata.has("a")).toBe(false);
    expect(assets.unavailable.has("a")).toBe(true);

    await vi.runAllTimersAsync();
    expect(assets.metadata.get("a")).toEqual(expect.objectContaining({ name: "A" }));
    expect(assets.unavailable.has("a")).toBe(false);
  });

  it("asks the relay when stored metadata can't be read", async () => {
    mocks.getAnyOf.mockRejectedValue(new Error("evicted"));
    mocks.getAssetsMetadata.mockResolvedValue([tokenA]);
    const assets = useAssetsStore();

    await assets.loadMetadata(["a"]);

    expect(assets.metadata.get("a")).toEqual(expect.objectContaining({ name: "A" }));
  });
});

describe("prices", () => {
  const TOKEN = "c".repeat(64);
  const pool = {
    ...ensureUTxOBigInt({
      boxId: "b".repeat(64),
      transactionId: "b".repeat(64),
      index: 0,
      value: "6000000000000",
      ergoTree: "",
      creationHeight: 1,
      assets: [
        { tokenId: "a".repeat(64), amount: "1" },
        { tokenId: "d".repeat(64), amount: "1000" },
        { tokenId: TOKEN, amount: "100000" }
      ],
      additionalRegisters: { R4: "04ca0f" }
    }),
    inclusionHeight: 90
  } as ConfirmedBox;

  const live = (headerId: string, confirmed: ConfirmedBox[]): Partial<SubscriptionState> => {
    const boxes: BoxView = {
      lastChange: { height: 90, headerId },
      confirmed,
      pending: [],
      spendable: confirmed
    };
    return { phase: "live", boxes };
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.listeners.clear();
    mocks.stored.clear();
    mocks.getAnyOf.mockReset().mockResolvedValue([{ ...tokenA, id: TOKEN }]);
    mocks.getAssetsMetadata.mockReset();
  });

  it("prices tokens from the pools once every DEX is live", async () => {
    vi.useFakeTimers();
    const assets = useAssetsStore();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(assets.prices.get(ERG_TOKEN_ID)?.fiat).toBe(2);
    vi.useRealTimers();

    // pricing reads stored metadata first, synchronously
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.(live("1", [pool]));
    expect(mocks.getAnyOf).not.toHaveBeenCalled();

    mocks.listeners.get(LITHOS_POOL_TEMPLATE)?.(live("2", []));
    await vi.waitFor(() => expect(assets.prices.get(TOKEN)).toEqual({ erg: 6, fiat: 12 }));
  });

  it("keeps the last prices until the pools are live", async () => {
    vi.useFakeTimers();
    const assets = useAssetsStore();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(assets.prices.size).toBe(1);
    vi.useRealTimers();

    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.({
      phase: "catching_up",
      boxes: live("1", [pool]).boxes
    });
    mocks.listeners.get(LITHOS_POOL_TEMPLATE)?.(live("2", []));

    expect(mocks.getAnyOf).not.toHaveBeenCalled();
  });

  it("prices pools that went live before the stored prices loaded", async () => {
    const assets = useAssetsStore();
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.(live("1", [pool]));
    mocks.listeners.get(LITHOS_POOL_TEMPLATE)?.(live("2", []));

    await vi.waitFor(() => expect(assets.prices.get(TOKEN)).toEqual({ erg: 6, fiat: 12 }));
  });

  it("keeps a token's last rate until its decimals can be read", async () => {
    vi.useFakeTimers();
    mocks.stored.set("ergoTokenRates", {
      lastUpdated: Date.now(),
      prices: new Map([
        [ERG_TOKEN_ID, { erg: 1, fiat: 2 }],
        [TOKEN, { erg: 5, fiat: 1 }]
      ])
    });
    mocks.getAnyOf.mockResolvedValue([]);
    mocks.getAssetsMetadata
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([{ ...tokenA, id: TOKEN }]);

    const assets = useAssetsStore();
    await vi.waitFor(() => expect(assets.prices.size).toBe(2));
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.(live("1", [pool]));
    mocks.listeners.get(LITHOS_POOL_TEMPLATE)?.(live("2", []));

    // revalued at the stored ERG price, rather than left out
    await vi.waitFor(() => expect(assets.prices.get(TOKEN)).toEqual({ erg: 5, fiat: 10 }));

    await vi.advanceTimersByTimeAsync(15_000);
    await vi.waitFor(() => expect(assets.prices.get(TOKEN)).toEqual({ erg: 6, fiat: 12 }));
    vi.useRealTimers();
  });

  it("writes a fresh ERG price and the pools' rates in one update", async () => {
    vi.useFakeTimers();
    const assets = useAssetsStore();
    const writes: unknown[] = [];
    watch(
      () => assets.prices,
      (prices) => writes.push(prices)
    );

    await vi.advanceTimersByTimeAsync(1_000);
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.(live("1", [pool]));
    mocks.listeners.get(LITHOS_POOL_TEMPLATE)?.(live("2", []));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(assets.prices.get(TOKEN)).toEqual({ erg: 6, fiat: 12 });
    expect(writes).toHaveLength(1);
    vi.useRealTimers();
  });

  it("prices from the live DEX when the relay refuses another", async () => {
    const OTHER = "e".repeat(64);
    mocks.stored.set("ergoTokenRates", {
      lastUpdated: Date.now(),
      prices: new Map([
        [ERG_TOKEN_ID, { erg: 1, fiat: 2 }],
        [OTHER, { erg: 3, fiat: 6 }]
      ])
    });

    const assets = useAssetsStore();
    await vi.waitFor(() => expect(assets.prices.size).toBe(2));
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.(live("1", [pool]));
    mocks.listeners.get(LITHOS_POOL_TEMPLATE)?.({ phase: "rejected" });

    await vi.waitFor(() => expect(assets.prices.get(TOKEN)).toEqual({ erg: 6, fiat: 12 }));
    // trades only on the refused DEX, so it keeps its last rate
    expect(assets.prices.get(OTHER)).toEqual({ erg: 3, fiat: 6 });
  });

  it("waits for every DEX when one was live before it was refused", async () => {
    mocks.stored.set("ergoTokenRates", {
      lastUpdated: Date.now(),
      prices: new Map([[ERG_TOKEN_ID, { erg: 1, fiat: 2 }]])
    });
    const assets = useAssetsStore();
    await vi.waitFor(() => expect(assets.prices.size).toBe(1));
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.(live("1", [pool]));
    mocks.listeners.get(ERGODEX_POOL_TEMPLATE)?.({ phase: "rejected" });

    await Promise.resolve();
    expect(mocks.getAnyOf).not.toHaveBeenCalled();
  });
});
