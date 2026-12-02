import { reactive, ref, watch } from "vue";
import { ensureUTxOBigInt } from "@fleet-sdk/common";
import type { BoxView, ConfirmedBox, SubscriptionState } from "@hergmes/sdk";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERGODEX_POOL_TEMPLATE, LITHOS_POOL_TEMPLATE } from "@/chains/ergo/dexPools";
import { IAssetInfo } from "@/types/database";
import { AssetType } from "@/types/internal";
import { useAssetsStore } from "./assetsStore";

const mocks = vi.hoisted(() => ({
  initialRelay: undefined as object | undefined,
  tipListeners: new Set<() => void>(),
  relay: { relay: undefined as object | undefined },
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
vi.mock("./relayStore", async () => {
  const { reactive } = await import("vue");
  return {
    useRelayStore: () => {
      mocks.relay = reactive({
        relay: mocks.initialRelay,
        follow: (
          key: { template: string },
          listener: (state: Partial<SubscriptionState>) => void
        ) => {
          mocks.listeners.set(key.template, listener);
          return () => mocks.listeners.delete(key.template);
        }
      });
      return mocks.relay;
    }
  };
});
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

const mockRelay = () => ({
  tip: { height: 100 },
  onTip: (listener: () => void) => {
    mocks.tipListeners.add(listener);
    return () => mocks.tipListeners.delete(listener);
  }
});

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
    mocks.tipListeners.clear();
    mocks.initialRelay = mockRelay();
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

  describe("of a pending mint", () => {
    const pendingA = { ...tokenA, pending: true };
    const tokenB = { ...tokenA, id: "b", name: "B" };

    async function nextTip(answer: object[] | undefined) {
      mocks.getAssetsMetadata.mockResolvedValueOnce(answer);
      mocks.tipListeners.forEach((listener) => listener());
      await vi.advanceTimersByTimeAsync(0);
    }

    async function load(answer: object[], options?: { persist: boolean }) {
      mocks.getAssetsMetadata.mockResolvedValueOnce(answer);
      const assets = useAssetsStore();
      await assets.loadMetadata(["a", "b"], options);
      return assets;
    }

    it("is shown but not stored until a block confirms it", async () => {
      const assets = await load([pendingA, tokenB]);
      expect(assets.metadata.get("a")).toEqual(expect.objectContaining({ name: "A" }));
      expect(mocks.bulkPut.mock.calls).toEqual([[[tokenB]]]);

      await nextTip([pendingA]);
      expect(mocks.bulkPut).toHaveBeenCalledTimes(1);

      await nextTip([tokenA]);
      expect(mocks.getAssetsMetadata).toHaveBeenLastCalledWith(["a"]);
      expect(mocks.bulkPut).toHaveBeenLastCalledWith([tokenA]);

      mocks.getAssetsMetadata.mockClear();
      mocks.tipListeners.forEach((listener) => listener());
      expect(mocks.getAssetsMetadata).not.toHaveBeenCalled();
    });

    it("follows a mint replaced by one with other metadata", async () => {
      const assets = await load([pendingA]);
      const replaced = { ...tokenA, name: "Other", decimals: 6 };

      await nextTip([replaced]);

      expect(assets.metadata.get("a")).toEqual(
        expect.objectContaining({ name: "Other", decimals: 6 })
      );
      expect(mocks.bulkPut.mock.calls).toEqual([[[replaced]]]);
    });

    it("is kept when the relay leaves it out or can't be asked", async () => {
      const assets = await load([pendingA]);

      await nextTip([]);
      await nextTip(undefined);
      expect(assets.metadata.get("a")).toEqual(expect.objectContaining({ name: "A" }));
      expect(assets.unavailable.has("a")).toBe(false);

      await nextTip([tokenA]);
      expect(mocks.bulkPut).toHaveBeenCalledWith([tokenA]);
    });

    it("is stored once confirmed only if a caller asked for it", async () => {
      await load([pendingA, { ...tokenB, pending: true }], { persist: false });
      await useAssetsStore().loadMetadata(["b"]);

      await nextTip([tokenA, tokenB]);

      expect(mocks.bulkPut.mock.calls).toEqual([[[tokenB]]]);
    });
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

  const RATES_KEY = "ergoPriceRates";
  const emit = (template: string, state: Partial<SubscriptionState>) =>
    mocks.listeners.get(template)?.(state);
  const storeRates = (tokens: [string, number][] = []) =>
    mocks.stored.set(RATES_KEY, { lastUpdated: Date.now(), ergFiat: 2, tokens: new Map(tokens) });

  async function pricedStore() {
    const assets = useAssetsStore();
    await assets.loadMetadata([TOKEN]);
    await vi.waitFor(() => expect(assets.pricesLoaded).toBe(true));
    return assets;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    mocks.listeners.clear();
    mocks.stored.clear();
    mocks.initialRelay = mockRelay();
    mocks.getAnyOf.mockReset().mockResolvedValue([{ ...tokenA, id: TOKEN }]);
    mocks.getAssetsMetadata.mockReset();
  });

  afterEach(() => vi.useRealTimers());

  it("prices tokens from the pools once every DEX is live", async () => {
    storeRates();
    const assets = await pricedStore();

    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    await vi.advanceTimersByTimeAsync(0);
    expect(assets.ergRate(TOKEN)).toBe(0);

    emit(LITHOS_POOL_TEMPLATE, live("2", []));
    await vi.advanceTimersByTimeAsync(0);
    expect(assets.ergRate(TOKEN)).toBe(6);
    expect(assets.ergPrice).toBe(2);
  });

  it("waits for every DEX of a relay set after the page opened", async () => {
    mocks.initialRelay = undefined;
    storeRates();
    const assets = await pricedStore();
    await vi.advanceTimersByTimeAsync(6_000);

    mocks.relay.relay = mockRelay();
    await vi.advanceTimersByTimeAsync(0);
    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    await vi.advanceTimersByTimeAsync(0);
    expect(assets.ergRate(TOKEN)).toBe(0);

    emit(LITHOS_POOL_TEMPLATE, live("2", []));
    await vi.advanceTimersByTimeAsync(0);
    expect(assets.ergRate(TOKEN)).toBe(6);
  });

  it("prices from the live DEXes once the wait is over", async () => {
    storeRates();
    const assets = await pricedStore();

    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    emit(LITHOS_POOL_TEMPLATE, { phase: "catching_up", boxes: live("2", []).boxes });
    await vi.advanceTimersByTimeAsync(0);
    expect(assets.ergRate(TOKEN)).toBe(0);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(assets.ergRate(TOKEN)).toBe(6);
  });

  it("prices pools that went live before the stored prices loaded", async () => {
    const assets = useAssetsStore();
    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    emit(LITHOS_POOL_TEMPLATE, live("2", []));
    await assets.loadMetadata([TOKEN]);
    await vi.advanceTimersByTimeAsync(0);

    expect(assets.ergRate(TOKEN)).toBe(6);
    expect(assets.ergPrice).toBe(2);
  });

  it("values a token with unknown decimals per unit", async () => {
    storeRates([["e".repeat(64), 60_000_000]]);
    const assets = await pricedStore();

    expect(assets.ergRate("e".repeat(64))).toBe(0.06);
  });

  it("writes a fresh ERG price and the pools' rates in one update", async () => {
    const assets = useAssetsStore();
    await assets.loadMetadata([TOKEN]);
    const writes: unknown[] = [];
    watch(
      () => [assets.ergPrice, assets.ergRate(TOKEN)],
      (prices) => writes.push(prices)
    );

    await vi.advanceTimersByTimeAsync(1_000);
    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    emit(LITHOS_POOL_TEMPLATE, live("2", []));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(writes).toEqual([[2, 6]]);
  });

  it("keeps the last rate of a token on a DEX the relay refused", async () => {
    const OTHER = "e".repeat(64);
    storeRates([[OTHER, 3_000_000_000]]);
    const assets = await pricedStore();

    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    emit(LITHOS_POOL_TEMPLATE, { phase: "rejected" });
    await vi.advanceTimersByTimeAsync(0);

    expect(assets.ergRate(TOKEN)).toBe(6);
    expect(assets.ergRate(OTHER)).toBe(3);
  });

  it("waits for every DEX when one was live before it was refused", async () => {
    storeRates();
    const assets = await pricedStore();

    emit(ERGODEX_POOL_TEMPLATE, live("1", [pool]));
    emit(ERGODEX_POOL_TEMPLATE, { phase: "rejected" });
    await vi.advanceTimersByTimeAsync(0);

    expect(assets.ergRate(TOKEN)).toBe(0);
  });
});
