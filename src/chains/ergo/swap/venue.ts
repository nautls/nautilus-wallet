import type { Base58String, ErgoTreeHex } from "@fleet-sdk/common";
import type { FleetPlugin } from "@fleet-sdk/core";
import { ERG_TOKEN_ID } from "@/constants/ergo";

/**
 * A swap of the sold asset for the bought one, set by what is sold (`amountIn`) or by what is
 * bought (`amountOut`), in each asset's base units.
 */
export type SwapRequest = {
  fromTokenId: string;
  toTokenId: string;
  /** In nanoERG, taken out of the ERG side of the trade. */
  txFee: bigint;
} & ({ amountIn: bigint; amountOut?: undefined } | { amountOut: bigint; amountIn?: undefined });

/** Why a venue can't fill a request: a smaller or a larger amount would do. */
export type NoRouteReason = "tooSmall" | "tooLarge";

/**
 * A trade a venue would make, every fee included, the network fee too: `amountIn` is all that
 * leaves the swapper's wallet, and `amountOut` all that reaches it.
 */
export type SwapQuote = {
  venue: SwapVenue;
  fromTokenId: string;
  toTokenId: string;
  amountIn: bigint;
  amountOut: bigint;
  /** The network fee the quote has in. */
  txFee: bigint;
};

/** One place to trade, frozen at the chain state it was read from. */
export interface SwapVenue {
  /** Stays the same as the venue's boxes are spent and replaced. */
  readonly id: string;
  readonly kind: string;
  /** The pairs it trades, each either way. */
  readonly pairs: readonly (readonly [string, string])[];

  /**
   * For `amountIn`, the most it pays; for `amountOut`, the least it takes to pay at least that.
   * Undefined when it doesn't trade the pair or won't now, whatever the amount.
   */
  quote(request: SwapRequest): SwapQuote | NoRouteReason | undefined;

  /** Makes the trade quoted, paying the network fee, with what's bought going to `recipient`. */
  plugin(quote: SwapQuote, options: SwapOptions): FleetPlugin;

  /** Shown as the route. */
  readonly name: string;

  /** Spends an ErgoTree v3 box, which not every wallet can sign yet. */
  readonly requiresV3?: boolean;

  /**
   * For a bank, its reserves against the coins it backs, and the range it trades every way in,
   * as ratios: 4 is 400%.
   */
  readonly reserveRatio?: { current: number; min: number; max: number };

  /** Every fee in the quote, but the network fee, worth in nanoERG what it costs the swapper. */
  fees(quote: SwapQuote): SwapFee[];

  /** How much less than its current price the trade gets, fees aside. */
  priceImpact?(quote: SwapQuote): number | undefined;
}

/** `share` is of the trade, as the venue charges it: 0 when it's waived. */
export type SwapFee = {
  kind: "pool" | "protocol" | "creator" | "service";
  share: number;
  nanoErgs: bigint;
};

export type SwapOptions = { recipient: Base58String | ErgoTreeHex; txFee: bigint };

/** The token traded against ERG, and which way, or undefined for a pair without ERG. */
export function ergPair(
  request: Pick<SwapRequest, "fromTokenId" | "toTokenId">
): { tokenId: string; buying: boolean } | undefined {
  const { fromTokenId, toTokenId } = request;
  if (fromTokenId === toTokenId) return;
  if (fromTokenId === ERG_TOKEN_ID) return { tokenId: toTokenId, buying: true };
  if (toTokenId === ERG_TOKEN_ID) return { tokenId: fromTokenId, buying: false };
}

/**
 * The least amount up to `max` that `pays`, searched by doubling then halving. A bank's fees round
 * down apart, so one unit more can pay a little less: the amount found pays, but a smaller one may
 * too. Undefined when nothing up to `max` pays.
 */
export function leastPaying(pays: (amount: bigint) => boolean, max: bigint): bigint | undefined {
  let low = 1n;
  let high = 1n;
  while (!pays(high)) {
    if (high >= max) return;
    low = high + 1n;
    high = high * 2n < max ? high * 2n : max;
  }

  while (low < high) {
    const mid = (low + high) / 2n;
    if (pays(mid)) high = mid;
    else low = mid + 1n;
  }
  return high;
}
