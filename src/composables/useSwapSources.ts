import { computed, type Ref, shallowRef, watch } from "vue";
import type { SigmaUSDBank } from "@fleet-sdk/ageusd-plugin";
import type { Amount, Box } from "@fleet-sdk/common";
import { useRelayStore } from "@/stores/relayStore";
import { ERGODEX_POOL_TEMPLATE } from "@/chains/ergo/dexPools";
import { parseN2TPool, type ErgoDexPool } from "@/chains/ergo/swap/ergoDex";
import { ERG_DECIMALS } from "@/constants/ergo";
import { SIGSRV_INFO, SIGUSD_INFO } from "@/dapps/sigma-usd/metadata";
import { createBank } from "@/dapps/sigma-usd/quotes";
import { useSigmaUsdBoxes } from "@/dapps/sigma-usd/useSigmaUsdBoxes";

/**
 * Anyone can mint a token named like a known one and open a pool for it, so a token is only
 * offered once one of its pools holds this much ERG.
 */
const MIN_LISTED_POOL_NANOERGS = 100n * 10n ** BigInt(ERG_DECIMALS);

/**
 * Follows every ErgoDEX ERG/token pool and the SigmaUSD bank, with the mempool applied, while the
 * calling component is mounted, so a swap can chain on a pool's pending successor.
 */
export function useSwapSources(): {
  pools: Ref<ErgoDexPool[]>;
  bank: Ref<SigmaUSDBank | undefined>;
  /** Tokens to offer for swapping with ERG. */
  tokenIds: Ref<Set<string>>;
  loading: Ref<boolean>;
} {
  const relayStore = useRelayStore();
  const pools = shallowRef<ErgoDexPool[]>([]);
  const poolsSettled = shallowRef(false);

  watch(
    () => relayStore.relay,
    (relay, _, onCleanup) => {
      pools.value = [];
      poolsSettled.value = false;
      if (!relay) return;

      // not `relayStore.follow`: its checkpoint for this key belongs to the asset pricing, which
      // follows the confirmed pools only
      const subscription = relay.subscribe({ template: ERGODEX_POOL_TEMPLATE });
      subscription.subscribe(({ phase, boxes }) => {
        if (phase !== "snapshot" && phase !== "catching_up") poolsSettled.value = true;
        if (phase !== "live" || !boxes) return;

        pools.value = uniquePools(boxes.spendable);
      });
      onCleanup(() => subscription.close());
    },
    { immediate: true }
  );

  const { bankBox, oracleBox, loading: bankLoading } = useSigmaUsdBoxes();
  const bank = computed(() =>
    bankBox.value && oracleBox.value ? createBank(bankBox.value, oracleBox.value) : undefined
  );

  const tokenIds = computed(() => {
    const ids = new Set([SIGUSD_INFO.tokenId, SIGSRV_INFO.tokenId]);
    for (const pool of pools.value) {
      if (pool.nanoErgs >= MIN_LISTED_POOL_NANOERGS) ids.add(pool.tokenId);
    }
    return ids;
  });

  const loading = computed(() => !poolsSettled.value || bankLoading.value);

  return { pools, bank, tokenIds, loading };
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
