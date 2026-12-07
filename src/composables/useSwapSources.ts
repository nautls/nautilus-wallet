import { computed, type Ref, shallowRef, watch } from "vue";
import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import type { Amount, Box } from "@fleet-sdk/common";
import type { Key } from "@hergmes/sdk";
import { useRelayStore } from "@/stores/relayStore";
import { useWalletStore } from "@/stores/walletStore";
import { ERGODEX_POOLS_KEY, LITHOS_POOLS_KEY } from "@/chains/ergo/services/assetPricingService";
import { parseErgoDexPool } from "@/chains/ergo/dex/ergoDex";
import { parseLithosPool } from "@/chains/ergo/dex/lithos";
import { deepestPools, MIN_POOL_NANOERGS, type PoolReserves } from "@/chains/ergo/dex/pools";
import { ergoDexVenue } from "@/chains/ergo/swap/venues/ergoDex";
import { lithosVenue } from "@/chains/ergo/swap/venues/lithos";
import { sigmaUsdVenue } from "@/chains/ergo/swap/venues/sigmaUsd";
import { canSignV3 } from "@/chains/ergo/transaction/blindSigning";
import type { SwapVenue } from "@/chains/ergo/swap/venue";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { createBank } from "@/chains/ergo/sigmaUsd/quotes";
import { useSigmaUsdBoxes } from "@/composables/useSigmaUsdBoxes";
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
   * Tokens to offer for swapping with ERG, each with the ERG its deepest confirmed pool holds:
   * the SigmaUSD coins, which the bank can always fill, and tokens with a deep enough pool.
   */
  listed: Ref<Map<string, bigint>>;
  loading: Ref<boolean>;
} {
  const wallet = useWalletStore();
  const pools = [
    usePools(ERGODEX_POOLS_KEY, parseErgoDexPool, ergoDexVenue),
    usePools(LITHOS_POOLS_KEY, parseLithosPool, lithosVenue)
  ];
  const sigmaUsd = useSigmaUsdBank();

  const signable = (venue: SwapVenue) => !venue.requiresV3 || canSignV3(wallet.type);
  const venues = computed(() => [
    ...pools.flatMap((source) => source.venues.value).filter(signable),
    ...sigmaUsd.venues.value
  ]);
  const listed = computed(() => {
    const confirmed = pools
      .flatMap((source) => source.confirmedPools.value)
      .filter(({ venue }) => signable(venue))
      .map(({ pool }) => pool);
    const deepest = deepestPools(confirmed, MIN_POOL_NANOERGS);
    return new Map([
      ...sigmaUsd.listed,
      ...[...deepest].map(([id, pool]) => [id, pool.nanoErgs] as const)
    ]);
  });
  const loading = computed(
    () => pools.some((source) => source.loading.value) || sigmaUsd.loading.value
  );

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

function useSigmaUsdBank() {
  const { bankBox, oracleBox, loading } = useSigmaUsdBoxes();
  const venues = computed(() =>
    bankBox.value && oracleBox.value
      ? [sigmaUsdVenue(createBank(bankBox.value, oracleBox.value))]
      : []
  );
  // the bank fills any amount it allows, whatever its reserves
  const listed = [
    SIGMA_USD_PARAMETERS.tokens.stableCoinId,
    SIGMA_USD_PARAMETERS.tokens.reserveCoinId
  ].map((id) => [id, 0n] as const);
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
