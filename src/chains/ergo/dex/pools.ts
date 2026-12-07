import { decode } from "@fleet-sdk/serializer";
import { ERG_DECIMALS } from "@/constants/ergo";

/** The least ERG a pool must hold to price its token, or to have it listed for swaps. */
export const MIN_POOL_NANOERGS = 1_000n * 10n ** BigInt(ERG_DECIMALS);

/** What a pool trades with: ERG against one token, both in base units. */
export type PoolReserves = { tokenId: string; nanoErgs: bigint; tokenAmount: bigint };

/**
 * A register's value, read as the contract reads it: a value of another type fails the contract
 * even where it decodes to the same JS type, as SShort and SInt both decode to a number.
 */
export function register<T>(value: string | undefined, type: string): T | undefined {
  try {
    const constant = decode<T>(value);
    return constant?.type.toString() === type ? constant.data : undefined;
  } catch {
    return;
  }
}

/**
 * Each token's pool with the most ERG, among those with at least `minNanoErgs`. Anyone can open a
 * pool at any price, but outweighing the real one takes more ERG than it holds.
 */
export function deepestPools(
  pools: Iterable<PoolReserves>,
  minNanoErgs: bigint
): Map<string, PoolReserves> {
  const deepest = new Map<string, PoolReserves>();
  for (const pool of pools) {
    if (pool.nanoErgs < minNanoErgs) continue;

    const current = deepest.get(pool.tokenId);
    if (!current || pool.nanoErgs > current.nanoErgs) deepest.set(pool.tokenId, pool);
  }

  return deepest;
}
