import { computed, reactive, shallowReactive, watch } from "vue";
import { acceptHMRUpdate, defineStore } from "pinia";
import { ensureDefaults, isEmpty, uniq } from "@fleet-sdk/common";
import type { BoxView, Key } from "@hergmes/sdk";
import {
  DEX_POOL_KEYS,
  poolFinder,
  poolRates,
  wholeTokenRate
} from "@/chains/ergo/services/assetPricingService";
import { coinGeckoService } from "@/chains/ergo/services/coinGeckoService";
import { type FetchedAssetInfo, getAssetsMetadata } from "@/chains/ergo/services/hergmesService";
import { log } from "@/common/logger";
import {
  ErgoTokenBlacklist,
  ergoTokenBlacklistService
} from "@/chains/ergo/services/tokenBlacklistService";
import { useWebExtStorage } from "@/composables/useWebExtStorage";
import { ERG_DECIMALS, ERG_TOKEN_ID } from "@/constants/ergo";
import { assetInfoDbService } from "@/database/assetInfoDbService";
import { IAssetInfo } from "@/types/database";
import { AssetType, BasicAssetMetadata } from "@/types/internal";
import { useAppStore } from "./appStore";
import { useRelayStore } from "./relayStore";

export type LoadMetadataOptions = { fetchInBackground: boolean; persist: boolean };

const ERG_METADATA: BasicAssetMetadata = { name: "ERG", decimals: ERG_DECIMALS };
const METADATA_RETRY_MS = 15_000;
const METADATA_RETRY_MAX_MS = 5 * 60_000;

/** How often ERG's fiat price is read; token prices follow the DEX pools as they change. */
const PRICE_RATES_UPDATE_INTERVAL = 5 * 30 * 1000;
/** How long prices wait for every DEX of a new relay, so the balance updates once. */
const POOLS_WAIT_MS = 5_000;

type PriceRates = {
  lastUpdated: number;
  ergFiat: number;
  /** nanoERG per token unit. */
  tokens: Map<string, number>;
};

const PRICE_RATES_DEFAULTS: PriceRates = { lastUpdated: 0, ergFiat: 0, tokens: new Map() };
const PRICE_RATES_SERIALIZER = {
  read: (raw: string): PriceRates => {
    const parsed = JSON.parse(raw);
    return {
      lastUpdated: parsed.lastUpdated,
      ergFiat: parsed.ergFiat,
      tokens: new Map<string, number>(parsed.tokens)
    };
  },
  write: (val: PriceRates): string =>
    JSON.stringify({
      lastUpdated: val.lastUpdated,
      ergFiat: val.ergFiat,
      tokens: Array.from(val.tokens.entries())
    })
};

export type TokenFlag = keyof ErgoTokenBlacklist;

const BLACKLIST_UPDATE_INTERVAL = 10 * 60 * 1000;
const BLACKLIST_DEFAULTS = {
  lastUpdated: 0,
  nsfw: [] as string[],
  scam: [] as string[]
};

const DEFAULT_DB_CONFIG = { shallow: true, mergeDefaults: true };

const elapsed = (interval: number, lastUpdated: number) => Date.now() - lastUpdated >= interval;

const usePrivateState = defineStore("_assets", () => ({
  blacklist: useWebExtStorage("ergoTokensBlacklist", BLACKLIST_DEFAULTS, DEFAULT_DB_CONFIG),
  prices: useWebExtStorage("ergoPriceRates", PRICE_RATES_DEFAULTS, {
    ...DEFAULT_DB_CONFIG,
    serializer: PRICE_RATES_SERIALIZER
  })
}));

export const useAssetsStore = defineStore("assets", () => {
  const app = useAppStore();
  const relayStore = useRelayStore();
  const privateState = usePrivateState();

  const metadata = shallowReactive(new Map([[ERG_TOKEN_ID, ERG_METADATA]]));

  const loaded = reactive({ blacklists: false, prices: false });
  let pools: Map<string, number> | undefined;
  let poolsComplete = true;
  let pricing = 0;
  let fiat: { value: number; fetchedAt: number } | undefined;
  let fiatFetch: Promise<void> | undefined;
  let poolsWaited = false;

  watch(
    () => privateState.blacklist,
    () => {
      loaded.blacklists = true;
      fetchBlacklists();
    },
    { once: true }
  );

  watch(
    () => privateState.prices,
    () => {
      loaded.prices = true;
      loadAssetPriceRates();
      // a page resumed from checkpoints can have its pools live before the stored prices load
      updatePrices();
    },
    { once: true }
  );

  watch(
    () => app.settings.conversionCurrency,
    () => loadAssetPriceRates(true)
  );

  watch(
    () => app.settings.blacklistedTokensLists,
    () => fetchBlacklists(true)
  );

  async function fetchBlacklists(force = false) {
    if (!loaded.blacklists) return;

    const lastUpdated = privateState.blacklist.lastUpdated ?? Date.now();
    if (!force && !elapsed(BLACKLIST_UPDATE_INTERVAL, lastUpdated)) return;

    const ergoBlacklists = await ergoTokenBlacklistService.fetch();
    if (!ergoBlacklists) return;

    privateState.blacklist = { ...ergoBlacklists, lastUpdated: Date.now() };
  }

  async function loadAssetPriceRates(force = false) {
    if (!loaded.prices) return;

    const lastUpdated = privateState.prices.lastUpdated ?? Date.now();
    if (!force && !elapsed(PRICE_RATES_UPDATE_INTERVAL, lastUpdated)) return;

    const fetch = coinGeckoService.getPrice(app.settings.conversionCurrency).then((value) => {
      if (value) fiat = { value, fetchedAt: Date.now() };
    });
    fiatFetch = fetch;
    await fetch;
    if (fiatFetch === fetch) fiatFetch = undefined;
    if (fiat) updatePrices();
  }

  watch(
    () => relayStore.relay,
    (relay, _, onCleanup) => {
      if (!relay) return;

      const views = new Map<Key, BoxView>();
      const refused = new Set<Key>();
      const findPools = poolFinder();
      const price = () => {
        const settled = DEX_POOL_KEYS.every((k) => views.has(k) || refused.has(k));
        if (views.size === 0 || (!settled && !poolsWaited)) return;

        pools = poolRates(findPools(views));
        poolsComplete = DEX_POOL_KEYS.every((k) => views.has(k));
        updatePrices();
      };
      poolsWaited = false;
      const wait = setTimeout(() => {
        poolsWaited = true;
        if (views.size > 0) price();
        else updatePrices();
      }, POOLS_WAIT_MS);

      const stops = DEX_POOL_KEYS.map((key) =>
        relayStore.follow(key, ({ phase, boxes, error }) => {
          if (phase === "rejected") {
            if (refused.has(key)) return;
            // final: the SDK retries passing failures as `waiting`
            log.warn("The relay refused DEX pools", key, error);
            refused.add(key);
            return price();
          }

          if (phase !== "live" || !boxes) return;
          // the mempool's changes come as often as blocks, but only blocks move the prices
          if (boxes.lastChange.headerId === views.get(key)?.lastChange.headerId) return;

          views.set(key, boxes);
          price();
        })
      );

      onCleanup(() => {
        clearTimeout(wait);
        pools = undefined;
        poolsComplete = true;
        stops.forEach((stop) => stop());
      });
    },
    { immediate: true }
  );

  async function updatePrices() {
    if (!loaded.prices) return;

    const run = ++pricing;
    await fiatFetch;
    if (run !== pricing) return;

    const current = pools;
    if (!current && fiat && relayStore.relay && !poolsWaited) return;

    const stored = privateState.prices;
    const tokens = new Map(current ?? stored.tokens);
    if (!poolsComplete) {
      for (const [id, rate] of stored.tokens) if (!tokens.has(id)) tokens.set(id, rate);
    }

    const fresh = fiat;
    fiat = undefined;
    // every open page writes the same prices, and each write wakes every other one
    if (!fresh && sameRates(tokens, stored.tokens)) return;

    privateState.prices = {
      lastUpdated: fresh?.fetchedAt ?? stored.lastUpdated,
      ergFiat: fresh?.value ?? stored.ergFiat,
      tokens
    };
  }

  const blacklist = computed(() => {
    let tokenIds = [] as string[];
    if (isEmpty(app.settings.blacklistedTokensLists) || isEmpty(privateState.blacklist)) {
      return tokenIds;
    }

    for (const listName of app.settings.blacklistedTokensLists) {
      const list = privateState.blacklist[listName as keyof ErgoTokenBlacklist];
      if (Array.isArray(list) && list.length > 0) tokenIds = tokenIds.concat(list);
    }

    return tokenIds;
  });

  /** Token blacklists as published, regardless of which ones are enabled in the settings. */
  const blacklists = computed((): ErgoTokenBlacklist => ({
    nsfw: privateState.blacklist.nsfw ?? [],
    scam: privateState.blacklist.scam ?? []
  }));

  const flagged = computed(() => ({
    scam: new Set(blacklists.value.scam),
    nsfw: new Set(blacklists.value.nsfw)
  }));

  /** The published blacklist that flags a token, scam first, whether or not it's enabled. */
  function flagOf(tokenId: string): TokenFlag | undefined {
    if (flagged.value.scam.has(tokenId)) return "scam";
    if (flagged.value.nsfw.has(tokenId)) return "nsfw";
  }

  const ergPrice = computed(() => privateState.prices.ergFiat);

  function ergRate(tokenId: string): number {
    if (tokenId === ERG_TOKEN_ID) return 1;

    const rate = privateState.prices.tokens.get(tokenId);
    // unknown decimals match how the balance is shown
    return rate ? wholeTokenRate(rate, metadata.get(tokenId)?.decimals ?? 0) : 0;
  }

  async function loadMetadata(tokenIds: string[], options?: Partial<LoadMetadataOptions>) {
    const { fetchInBackground, persist } = ensureDefaults(options, {
      fetchInBackground: false,
      persist: true
    });

    if (persist) {
      for (const id of tokenIds) if (pendingMints.has(id)) pendingMints.set(id, true);
    }

    const unloaded = uniq(tokenIds).filter((x) => !metadata.has(x));
    if (unloaded.length === 0) return;

    let dbMeta: IAssetInfo[] = [];
    try {
      dbMeta = await assetInfoDbService.getAnyOf(unloaded);
    } catch (e) {
      log.error("Failed to read stored metadata", e);
    }
    patchMetadata(dbMeta);

    const stored = new Set(dbMeta.map((x) => x.id));
    const missing = unloaded.filter((id) => !stored.has(id));
    if (missing.length === 0) return;

    const loading = loadRemoteMetadata(missing, persist);
    if (!fetchInBackground) await loading;
  }

  /** Tokens whose metadata couldn't be fetched; they are tried again until it is. */
  const unavailable = shallowReactive(new Set<string>());
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = METADATA_RETRY_MS;

  /** Tokens whose mint is in the mempool, and whether to store their metadata once it confirms. */
  const pendingMints = new Map<string, boolean>();
  let refreshingMints = false;

  watch(
    () => relayStore.relay,
    (relay, _, onCleanup) => {
      if (relay) onCleanup(relay.onTip(refreshPendingMints));
    },
    { immediate: true }
  );

  async function refreshPendingMints() {
    if (refreshingMints || pendingMints.size === 0) return;

    refreshingMints = true;
    try {
      // a token left out stays as it is: the relay can miss pending mints right after a reorg
      const fetched = await getAssetsMetadata([...pendingMints.keys()]);
      if (fetched) await applyFetched(fetched, false);
    } finally {
      refreshingMints = false;
    }
  }

  async function loadRemoteMetadata(missing: string[], persist: boolean) {
    const fetched = await getAssetsMetadata(missing);
    if (!fetched) {
      for (const id of missing) unavailable.add(id);
      scheduleRetry();
      return;
    }

    const known = new Set(fetched.map((x) => x.id));
    // kept in memory only, so a token the relay hasn't indexed yet is asked for next session
    patchMetadata(missing.filter((id) => !known.has(id)).map(unknownMetadata));
    await applyFetched(fetched, persist);
  }

  async function applyFetched(fetched: FetchedAssetInfo[], persist: boolean) {
    patchMetadata(fetched);

    const confirmed: IAssetInfo[] = [];
    for (const info of fetched) {
      const store = persist || pendingMints.get(info.id) === true;
      if (info.pending) {
        pendingMints.set(info.id, store);
      } else {
        pendingMints.delete(info.id);
        if (store) confirmed.push(info);
      }
    }

    if (confirmed.length === 0) return;
    await assetInfoDbService
      .bulkPut(confirmed)
      .catch((e) => log.error("Failed to store metadata", e));
  }

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(retryUnavailable, retryDelay);
    retryDelay = Math.min(retryDelay * 2, METADATA_RETRY_MAX_MS);
  }

  async function retryUnavailable() {
    retryTimer = undefined;
    const before = unavailable.size;
    if (before > 0) await loadRemoteMetadata([...unavailable], false);
    if (unavailable.size === 0) retryDelay = METADATA_RETRY_MS;
  }

  function patchMetadata(patch: IAssetInfo[]) {
    if (patch.length === 0) return;
    for (const info of patch) {
      unavailable.delete(info.id);
      metadata.set(info.id, {
        name: info.name,
        decimals: info.decimals,
        type: info.subtype,
        artworkUrl: info.artworkCover ?? info.artworkUrl
      });
    }
  }

  const pricesLoaded = computed(() => loaded.prices);

  return {
    blacklist,
    blacklists,
    flagOf,
    metadata,
    unavailable,
    ergPrice,
    ergRate,
    pricesLoaded,
    loadMetadata
  };
});

function sameRates(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, rate] of a) if (b.get(id) !== rate) return false;

  return true;
}

function unknownMetadata(id: string): IAssetInfo {
  return { id, mintingBoxId: "", type: AssetType.Unknown };
}

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useAssetsStore, import.meta.hot));
}
