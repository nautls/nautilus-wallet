import { computed, type Ref, shallowRef, watch } from "vue";
import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import type { Amount, Box } from "@fleet-sdk/common";
import { useRelayStore } from "@/stores/relayStore";
import { ERGODEX_POOL_TEMPLATE } from "@/chains/ergo/dexPools";
import { ergoDexVenue, parseN2TPool, type ErgoDexPool } from "@/chains/ergo/swap/ergoDex";
import { sigmaUsdVenue } from "@/chains/ergo/swap/sigmaUsd";
import type { SwapVenue } from "@/chains/ergo/swap/venue";
import { ERG_DECIMALS, ERG_TOKEN_ID } from "@/constants/ergo";
import { createBank } from "@/dapps/sigma-usd/quotes";
import { useSigmaUsdBoxes } from "@/dapps/sigma-usd/useSigmaUsdBoxes";
import { assetIconMap } from "@/mappers/assetIconMap";

/** A token is only offered to buy once one of its pools holds this much ERG. */
const MIN_LISTED_POOL_NANOERGS = 1_000n * 10n ** BigInt(ERG_DECIMALS);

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
  const ergoDex = useErgoDexPools();
  const sigmaUsd = useSigmaUsdBank();
  const venues = computed(() => [...ergoDex.venues.value, ...sigmaUsd.venues.value]);
  const loading = computed(() => ergoDex.loading.value || sigmaUsd.loading.value);

  return { venues, listed: ergoDex.listed, loading };
}

/** Every ErgoDEX ERG/token pool, and the tokens deep enough to list. */
function useErgoDexPools() {
  const relayStore = useRelayStore();
  const pools = shallowRef<ErgoDexPool[]>([]);
  /** Ranks listings: a pending tx could pad a pool for as long as it takes to be listed. */
  const confirmedPools = shallowRef<ErgoDexPool[]>([]);
  const poolsSettled = shallowRef(false);

  watch(
    () => relayStore.relay,
    (relay, _, onCleanup) => {
      pools.value = [];
      confirmedPools.value = [];
      poolsSettled.value = false;
      if (!relay) return;

      // not `relayStore.follow`: its checkpoint for this key belongs to the asset pricing, which
      // follows the confirmed pools only
      const subscription = relay.subscribe({ template: ERGODEX_POOL_TEMPLATE });
      subscription.subscribe(({ phase, boxes }) => {
        if (phase !== "snapshot" && phase !== "catching_up") poolsSettled.value = true;
        if (phase !== "live" || !boxes) return;

        pools.value = uniquePools(boxes.spendable);
        confirmedPools.value = uniquePools(boxes.confirmed);
      });
      onCleanup(() => subscription.close());
    },
    { immediate: true }
  );

  const listed = computed(() => {
    const bankCoins = [
      SIGMA_USD_PARAMETERS.tokens.stableCoinId,
      SIGMA_USD_PARAMETERS.tokens.reserveCoinId
    ];
    const depths = new Map(bankCoins.map((id) => [id, 0n]));
    for (const pool of confirmedPools.value) {
      if (pool.nanoErgs < MIN_LISTED_POOL_NANOERGS) continue;
      if (pool.nanoErgs > (depths.get(pool.tokenId) ?? 0n)) depths.set(pool.tokenId, pool.nanoErgs);
    }
    return depths;
  });

  return {
    venues: computed(() => pools.value.map(ergoDexVenue)),
    listed,
    loading: computed(() => !poolsSettled.value)
  };
}

function useSigmaUsdBank() {
  const { bankBox, oracleBox, loading } = useSigmaUsdBoxes();
  const venues = computed(() =>
    bankBox.value && oracleBox.value
      ? [sigmaUsdVenue(createBank(bankBox.value, oracleBox.value))]
      : []
  );
  return { venues, loading };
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
function uniquePools(boxes: readonly Box<Amount>[]): ErgoDexPool[] {
  const byNft = new Map<string, ErgoDexPool>();
  for (const box of boxes) {
    const pool = parseN2TPool(box);
    if (pool && !byNft.has(box.assets[0].tokenId)) byNft.set(box.assets[0].tokenId, pool);
  }
  return [...byNft.values()];
}
