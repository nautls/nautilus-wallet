import type { Amount, Box } from "@fleet-sdk/common";
import type { BoxView } from "@hergmes/sdk";
import { bn, decimalize } from "@/common/bigNumber";
import { ERG_DECIMALS, ERG_TOKEN_ID } from "@/constants/ergo";
import {
  deepestPools,
  ERGODEX_POOL_TEMPLATE,
  LITHOS_POOL_TEMPLATE,
  parseErgoDexPool,
  parseLithosPool,
  type PoolReserves
} from "../dexPools";

const MIN_POOL_NANOERGS = 1_000n * 10n ** BigInt(ERG_DECIMALS);
/** About 30 days of blocks. */
const MAX_POOL_IDLE_BLOCKS = 30 * 720;

const PARSERS = new Map<string, (box: Box<Amount>) => PoolReserves | undefined>([
  [ERGODEX_POOL_TEMPLATE, parseErgoDexPool],
  [LITHOS_POOL_TEMPLATE, parseLithosPool]
]);

/** The pool contracts tokens are priced from. */
export const DEX_POOL_TEMPLATES = [...PARSERS.keys()];

export type AssetRate = { erg: number; fiat: number };

/**
 * Each token's deepest ERG pool across DEXes, from each template's confirmed boxes: a pending
 * swap may still be dropped.
 */
export function findPools(views: Map<string, BoxView>, height: number): Map<string, PoolReserves> {
  const pools: PoolReserves[] = [];
  for (const [template, view] of views) {
    const parse = PARSERS.get(template);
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

/** ERG per whole token; tokens with no known `decimals` are left out. */
export function poolRates(
  pools: Map<string, PoolReserves>,
  decimalsOf: (tokenId: string) => number | undefined
): Map<string, number> {
  const rates = new Map<string, number>();
  for (const [id, pool] of pools) {
    const decimals = decimalsOf(id);
    if (decimals === undefined) continue;

    const ergs = decimalize(bn(pool.nanoErgs), ERG_DECIMALS);
    rates.set(id, ergs.div(decimalize(bn(pool.tokenAmount), decimals)).toNumber());
  }

  return rates;
}

/** ERG and each token's rate in ERG, with their fiat value at `ergFiat`. */
export function assetRates(ergFiat: number, tokens: Map<string, number>): Map<string, AssetRate> {
  const rates = new Map<string, AssetRate>([[ERG_TOKEN_ID, { erg: 1, fiat: ergFiat }]]);
  for (const [id, erg] of tokens) rates.set(id, { erg, fiat: erg * ergFiat });

  return rates;
}
