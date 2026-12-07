import type { Amount, Box } from "@fleet-sdk/common";
import type { BoxView, Key } from "@hergmes/sdk";
import { bn } from "@/common/bigNumber";
import { ERG_DECIMALS } from "@/constants/ergo";
import { ERGODEX_N2T_POOL_ADDRESS, parseErgoDexPool } from "../dex/ergoDex";
import { LITHOS_POOL_TEMPLATE, parseLithosPool } from "../dex/lithos";
import { deepestPools, MIN_POOL_NANOERGS, type PoolReserves } from "../dex/pools";

export const ERGODEX_POOLS_KEY: Key = { address: ERGODEX_N2T_POOL_ADDRESS };
/** Each Lithos pool has a tree of its own, so only the template finds them all. */
export const LITHOS_POOLS_KEY: Key = { template: LITHOS_POOL_TEMPLATE };

const PARSERS = new Map<Key, (box: Box<Amount>) => PoolReserves | undefined>([
  [ERGODEX_POOLS_KEY, parseErgoDexPool],
  [LITHOS_POOLS_KEY, parseLithosPool]
]);

/** The relay keys of the pools tokens are priced from. */
export const DEX_POOL_KEYS = [...PARSERS.keys()];

/**
 * Finds each token's deepest ERG pool across DEXes, from each key's confirmed boxes: a pending
 * swap may still be dropped. Each block changes few pools, so a box is parsed once, and kept for
 * as long as the next call still holds it.
 */
export function poolFinder(): (views: Map<Key, BoxView>) => Map<string, PoolReserves> {
  let parsed = new Map<string, PoolReserves | undefined>();

  return (views) => {
    const seen = new Map<string, PoolReserves | undefined>();
    const pools: PoolReserves[] = [];
    for (const [key, view] of views) {
      const parse = PARSERS.get(key);
      if (!parse) continue;

      for (const box of view.confirmed) {
        const pool = parsed.has(box.boxId) ? parsed.get(box.boxId) : parse(box);
        seen.set(box.boxId, pool);
        if (pool) pools.push(pool);
      }
    }

    parsed = seen;
    return deepestPools(pools, MIN_POOL_NANOERGS);
  };
}

/** nanoERG per token unit. */
export function poolRates(pools: Map<string, PoolReserves>): Map<string, number> {
  const rates = new Map<string, number>();
  for (const [id, pool] of pools) {
    rates.set(id, bn(pool.nanoErgs).div(bn(pool.tokenAmount)).toNumber());
  }

  return rates;
}

export function wholeTokenRate(unitRate: number, decimals: number): number {
  return bn(unitRate)
    .shiftedBy(decimals - ERG_DECIMALS)
    .toNumber();
}
