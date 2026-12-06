import type { Amount, Box } from "@fleet-sdk/common";
import type { BoxView, Key } from "@hergmes/sdk";
import { bn } from "@/common/bigNumber";
import { ERG_DECIMALS } from "@/constants/ergo";
import {
  deepestPools,
  ERGODEX_N2T_POOL_ADDRESS,
  LITHOS_POOL_TEMPLATE,
  MIN_POOL_NANOERGS,
  parseErgoDexPool,
  parseLithosPool,
  type PoolReserves
} from "../dexPools";

/** About 30 days of blocks. */
const MAX_POOL_IDLE_BLOCKS = 30 * 720;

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
 * Each token's deepest ERG pool across DEXes, from each key's confirmed boxes: a pending swap may
 * still be dropped.
 */
export function findPools(views: Map<Key, BoxView>, height: number): Map<string, PoolReserves> {
  const pools: PoolReserves[] = [];
  for (const [key, view] of views) {
    const parse = PARSERS.get(key);
    if (!parse) continue;

    for (const box of view.confirmed) {
      // a pool box is replaced by every swap, so one left alone that long has a price nobody trades at
      if (height - box.inclusionHeight > MAX_POOL_IDLE_BLOCKS) continue;

      const pool = parse(box);
      if (pool) pools.push(pool);
    }
  }

  return deepestPools(pools, MIN_POOL_NANOERGS);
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
