import { computed, reactive, shallowReactive, watch } from "vue";
import { acceptHMRUpdate, defineStore } from "pinia";
import { ensureDefaults, isEmpty, uniq } from "@fleet-sdk/common";
import type { BoxView } from "@hergmes/sdk";
import { storage } from "webextension-polyfill";
import {
  DEX_POOL_TEMPLATES,
  findPools,
  poolRates,
  wholeTokenRate
} from "@/chains/ergo/services/assetPricingService";
import { coinGeckoService } from "@/chains/ergo/services/coinGeckoService";
import { getAssetsMetadata } from "@/chains/ergo/services/hergmesService";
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
const LEGACY_PRICES_KEY = "ergoTokenRates";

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

      const views = new Map<string, BoxView>();
      const refused = new Set<string>();
      const price = () => {
        const settled = DEX_POOL_TEMPLATES.every((t) => views.has(t) || refused.has(t));
        if (views.size === 0 || (!settled && !poolsWaited)) return;

        const height =
          relay.tip?.height ?? Math.max(...[...views.values()].map((v) => v.lastChange.height));
        pools = poolRates(findPools(views, height));
        poolsComplete = DEX_POOL_TEMPLATES.every((t) => views.has(t));
        updatePrices();
      };
      poolsWaited = false;
      const wait = setTimeout(() => {
        poolsWaited = true;
        if (views.size > 0) price();
        else updatePrices();
      }, POOLS_WAIT_MS);

      const stops = DEX_POOL_TEMPLATES.map((template) =>
        relayStore.follow({ template }, ({ phase, boxes, error }) => {
          if (phase === "rejected") {
            if (refused.has(template)) return;
            // final: the SDK retries passing failures as `waiting`
            log.warn(`The relay refused DEX pool template ${template}`, error);
            refused.add(template);
            return price();
          }

          if (phase !== "live" || !boxes) return;
          // the mempool's changes come as often as blocks, but only blocks move the prices
          if (boxes.lastChange.headerId === views.get(template)?.lastChange.headerId) return;

          views.set(template, boxes);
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

  async function loadRemoteMetadata(missing: string[], persist: boolean) {
    const fetched = await getAssetsMetadata(missing);
    if (!fetched) {
      for (const id of missing) unavailable.add(id);
      scheduleRetry();
      return;
    }

    const known = new Set(fetched.map((x) => x.id));
    // kept in memory only, so a token the relay hasn't indexed yet is asked for next session
    patchMetadata([...fetched, ...missing.filter((id) => !known.has(id)).map(unknownMetadata)]);
    if (persist && fetched.length > 0) {
      await assetInfoDbService
        .bulkPut(fetched)
        .catch((e) => log.error("Failed to store metadata", e));
    }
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
