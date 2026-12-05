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
  /** In nanoERG. The same for every venue, so it only rules out trades it would eat up. */
  txFee: bigint;
} & ({ amountIn: bigint; amountOut?: undefined } | { amountOut: bigint; amountIn?: undefined });

/** Why a venue can't fill a request: a smaller or a larger amount would do. */
export type NoRouteReason = "tooSmall" | "tooLarge";

/**
 * A trade a venue would make. Amounts are gross of the network fee, which every venue charges the
 * swapper once, so quotes from any venues compare as they are.
 */
export type SwapQuote = {
  venue: SwapVenue;
  fromTokenId: string;
  toTokenId: string;
  amountIn: bigint;
  amountOut: bigint;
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

  /** For the route line: an i18n key, and the fees it names as shares of the trade. */
  label(): { key: string; fees: Record<string, number> };

  /** How much less than its current price the trade gets, fees aside. */
  priceImpact?(quote: SwapQuote): number | undefined;
}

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
