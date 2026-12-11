import { computed, type Ref, shallowRef, watch } from "vue";
import {
  type AgeUSDBankBox,
  type CoinType,
  type OracleBox,
  SIGMA_USD_PARAMETERS
} from "@fleet-sdk/ageusd-plugin";
import type { Amount, Box } from "@fleet-sdk/common";
import type { Key } from "@hergmes/sdk";
import { useRelayStore } from "@/stores/relayStore";
import { useWalletStore } from "@/stores/walletStore";
import { ERGODEX_POOLS_KEY, LITHOS_POOLS_KEY } from "@/chains/ergo/services/assetPricingService";
import { parseErgoDexPool } from "@/chains/ergo/dex/ergoDex";
import {
  HODLERG_BANK_NFT,
  HODLERG_BANK_TREE,
  HODLERG_TOKEN_ID,
  parseHodlErgBank
} from "@/chains/ergo/dex/hodlErg";
import { parseLithosPool } from "@/chains/ergo/dex/lithos";
import { deepestPools, MIN_POOL_NANOERGS, type PoolReserves } from "@/chains/ergo/dex/pools";
import { ergoDexVenue } from "@/chains/ergo/swap/venues/ergoDex";
import { hodlErgVenue } from "@/chains/ergo/swap/venues/hodlErg";
import { lithosVenue } from "@/chains/ergo/swap/venues/lithos";
import { sigmaUsdVenue } from "@/chains/ergo/swap/venues/sigmaUsd";
import { canSignV3 } from "@/chains/ergo/transaction/blindSigning";
import type { SwapVenue } from "@/chains/ergo/swap/venue";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { bankAllows, createBank } from "@/chains/ergo/sigmaUsd/quotes";
import { useRelayBox } from "@/composables/useRelayBox";
import { assetIconMap } from "@/mappers/assetIconMap";

/** Tokens the wallet ships an icon for: they keep their names against any other token. */
export const KNOWN_TOKEN_IDS: ReadonlySet<string> = new Set([ERG_TOKEN_ID, ...assetIconMap.keys()]);

/**
 * Every venue to swap through, with the mempool applied so a swap can chain on a pending
 * successor, while the calling component is mounted.
 */
export function useSwapSources(): {
  venues: Ref<SwapVenue[]>;
  /**
   * Tokens to offer for swapping with ERG, each with the ERG behind it: the most of its deepest
   * confirmed pool's and, while it mints the token, its bank's. The SigmaUSD coins and hodlERG are
   * listed whenever their banks load, and other tokens with a deep enough pool. Empty until every
   * source has loaded, so the list isn't reordered as each one comes in.
   */
  listed: Ref<Map<string, bigint>>;
  loading: Ref<boolean>;
} {
  const wallet = useWalletStore();
  const pools = [
    usePools(ERGODEX_POOLS_KEY, parseErgoDexPool, ergoDexVenue),
    usePools(LITHOS_POOLS_KEY, parseLithosPool, lithosVenue)
  ];
  const banks = [useSigmaUsdBank(), useHodlErg()];

  const signable = (venue: SwapVenue) => !venue.requiresV3 || canSignV3(wallet.type);
  const venues = computed(() => [
    ...pools.flatMap((source) => source.venues.value).filter(signable),
    ...banks.flatMap((source) => source.venues.value)
  ]);
  const loading = computed(() => [...pools, ...banks].some((source) => source.loading.value));
  const listed = computed(() => {
    if (loading.value) return new Map<string, bigint>();
    const confirmed = pools
      .flatMap((source) => source.confirmedPools.value)
      .filter(({ venue }) => signable(venue))
      .map(({ pool }) => pool);
    const deepest = deepestPools(confirmed, MIN_POOL_NANOERGS);
    const depths = new Map(banks.flatMap((source) => source.listed.value));
    for (const [id, pool] of deepest) {
      if (pool.nanoErgs > (depths.get(id) ?? 0n)) depths.set(id, pool.nanoErgs);
    }
    return depths;
  });

  return { venues, listed, loading };
}

/** Every pool under `key` that `parse` reads, each traded through by its `venueOf`. */
function usePools<P extends PoolReserves>(
  key: Key,
  parse: (box: Box<Amount>) => P | undefined,
  venueOf: (pool: P) => SwapVenue
) {
  const relayStore = useRelayStore();
  const venues = shallowRef<SwapVenue[]>([]);
  /** Ranks listings: a pending tx could pad a pool for as long as it takes to be listed. */
  const confirmedPools = shallowRef<NonNullable<ParsedPool>[]>([]);
  const poolsSettled = shallowRef(false);
  const parsePool = (box: Box<Amount>): ParsedPool => {
    const pool = parse(box);
    return pool && { pool, venue: venueOf(pool) };
  };

  watch(
    () => relayStore.relay,
    (relay, _, onCleanup) => {
      venues.value = [];
      confirmedPools.value = [];
      poolsSettled.value = false;
      if (!relay) return;

      // each message holds every pool, though few changed: those that didn't are parsed once
      let parsed = new Map<string, ParsedPool>();
      // followed, not subscribed, so whichever of this and the asset pricing holds the key first
      // resumes it from its checkpoint
      const stop = relayStore.follow(key, ({ phase, boxes }) => {
        if (phase !== "snapshot" && phase !== "catching_up") poolsSettled.value = true;
        if (phase !== "live" || !boxes) return;

        const seen = new Map<string, ParsedPool>();
        const parseOnce = (box: Box<Amount>) => {
          const known = seen.get(box.boxId) ?? parsed.get(box.boxId) ?? parsePool(box);
          seen.set(box.boxId, known);
          return known;
        };
        venues.value = uniquePools(boxes.spendable, parseOnce).map(({ venue }) => venue);
        confirmedPools.value = uniquePools(boxes.confirmed, parseOnce);
        parsed = seen;
      });
      onCleanup(stop);
    },
    { immediate: true }
  );

  return { venues, confirmedPools, loading: computed(() => !poolsSettled.value) };
}

type ParsedPool = { pool: PoolReserves; venue: SwapVenue } | undefined;

/**
 * A tx chains on a pending bank box, and reads a pending oracle box as a data input, which the
 * node accepts: the tx then fails only if that oracle update does, not whenever the update
 * confirms first.
 */
function useSigmaUsdBank() {
  const bank = useRelayBox<AgeUSDBankBox>(SIGMA_USD_PARAMETERS.tokens.nftId, (view) =>
    view.spendable.find((box) => box.ergoTree === SIGMA_USD_PARAMETERS.contract)
  );
  const oracle = useRelayBox<OracleBox>(
    SIGMA_USD_PARAMETERS.oracle.nftId,
    (view) => view.spendable[0]
  );
  const sigmaUsd = computed(
    () => bank.box.value && oracle.box.value && createBank(bank.box.value, oracle.box.value)
  );
  const venues = computed(() => (sigmaUsd.value ? [sigmaUsdVenue(sigmaUsd.value)] : []));
  const listed = computed(() => {
    const bank = sigmaUsd.value;
    if (!bank) return [];
    const { stableCoinId, reserveCoinId } = SIGMA_USD_PARAMETERS.tokens;
    const depth = (coin: CoinType) => (bankAllows(bank, "buy", coin) ? bank.baseReserves : 0n);
    return [
      [stableCoinId, depth("stable")],
      [reserveCoinId, depth("reserve")]
    ] as const;
  });
  const loading = computed(() => bank.loading.value || oracle.loading.value);
  return { venues, listed, loading };
}

function useHodlErg() {
  const { box, loading } = useRelayBox(HODLERG_BANK_NFT, (view) =>
    view.spendable.find((box) => box.ergoTree === HODLERG_BANK_TREE)
  );
  const bank = computed(() => box.value && parseHodlErgBank(box.value));
  const venues = computed(() => (bank.value ? [hodlErgVenue(bank.value)] : []));
  // it mints whatever its reserve of coins allows
  const listed = computed(() =>
    bank.value ? [[HODLERG_TOKEN_ID, bank.value.nanoErgs] as const] : []
  );
  return { venues, listed, loading };
}

/**
 * Keeps one token per name, so a token named like another can't sit beside it in the list. A
 * known token always keeps its name, listed or not; among the others, the deepest pool wins.
 * Tokens without a name are kept: they show as their id.
 */
export function uniqueByName(
  listed: Map<string, bigint>,
  nameOf: (tokenId: string) => string | undefined,
  knownTokenIds: ReadonlySet<string> = KNOWN_TOKEN_IDS
): string[] {
  const reserved = new Set<string>();
  for (const tokenId of knownTokenIds) {
    const name = normalize(nameOf(tokenId));
    if (name) reserved.add(name);
  }

  const kept: string[] = [];
  const byName = new Map<string, [string, bigint]>();
  for (const [tokenId, depth] of listed) {
    const name = normalize(nameOf(tokenId));
    if (knownTokenIds.has(tokenId) || !name) {
      kept.push(tokenId);
      continue;
    }
    if (reserved.has(name)) continue;

    const held = byName.get(name);
    if (!held || depth > held[1]) byName.set(name, [tokenId, depth]);
  }

  return [...kept, ...[...byName.values()].map(([tokenId]) => tokenId)];
}

/**
 * Folds case, width, accents, spacing and invisible characters, so "Sig USD", "ｓｉｇｕｓｄ",
 * "SïgUSD" and "Sig\u200BUSD" all collide with "SigUSD". Letters of other scripts that look
 * alike, like a Cyrillic "с", still pass: the token id tells those apart.
 */
function normalize(name: string | undefined): string | undefined {
  return (
    name
      ?.normalize("NFKD")
      .replace(/[\p{Cf}\p{M}\p{Z}\s]/gu, "")
      .toLowerCase() || undefined
  );
}

/**
 * For a moment after a block that confirmed another spend of a pool than the pending one, both
 * its confirmed box and the pending successor are listed. Confirmed boxes come first, and only
 * they are still spendable then.
 */
function uniquePools(
  boxes: readonly Box<Amount>[],
  parse: (box: Box<Amount>) => ParsedPool
): NonNullable<ParsedPool>[] {
  const byNft = new Map<string, NonNullable<ParsedPool>>();
  for (const box of boxes) {
    const parsed = parse(box);
    if (parsed && !byNft.has(box.assets[0].tokenId)) byNft.set(box.assets[0].tokenId, parsed);
  }
  return [...byNft.values()];
}
