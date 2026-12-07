import type { Base58String, ErgoTreeHex } from "@fleet-sdk/common";
import { OutputBuilder, SAFE_MIN_BOX_VALUE, type FleetPlugin } from "@fleet-sdk/core";
import { decode } from "@fleet-sdk/serializer";
import { ERG_TOKEN_ID, SERVICE_FEE_ADDRESS } from "@/constants/ergo";
import {
  ergPair,
  type NoRouteReason,
  type SwapFee,
  type SwapQuote,
  type SwapVenue
} from "../venue";

export type SwapDirection = "ergToToken" | "tokenToErg";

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

export type PoolSwap = {
  direction: SwapDirection;
  amountIn: bigint;
  amountOut: bigint;
  recipient: Base58String | ErgoTreeHex;
};

/** An ERG/token pool spent directly, at the box it was read from. */
export interface ErgPool extends Pick<SwapVenue, "kind" | "name" | "requiresV3"> {
  /** The pool's NFT, the same across its boxes. */
  readonly id: string;
  readonly tokenId: string;

  /** The most the pool pays for `amountIn`, or why it pays nothing. */
  quote(direction: SwapDirection, amountIn: bigint): bigint | NoRouteReason;

  /** The least the pool takes to pay at least `amountOut`, or undefined when it can't. */
  quoteInput(direction: SwapDirection, amountOut: bigint): bigint | undefined;

  /**
   * Makes the trade. Bought tokens go to `recipient`; bought ERG is left over for the change, so
   * even an amount too small for a box of its own can be sold, and the caller must send the
   * change to the seller.
   */
  plugin(swap: PoolSwap): FleetPlugin;

  /** All the pool keeps of the trade: its share, and what that costs in nanoERG. */
  fee(swap: Omit<PoolSwap, "recipient">): { share: number; nanoErgs: bigint };

  /** How much less than the current price the trade gets, fees aside. */
  priceImpact(direction: SwapDirection, amountIn: bigint): number;
}

/**
 * The wallet's fee on pool swaps, on the ERG side of the trade: out of what the buyer spends or
 * what the seller gets. Waived when it couldn't fill a box of its own.
 */
export const SERVICE_FEE = { share: 9n, of: 1000n, address: SERVICE_FEE_ADDRESS };

export function serviceFeeOn(nanoErgs: bigint): bigint {
  const fee = (nanoErgs * SERVICE_FEE.share) / SERVICE_FEE.of;
  return fee < SAFE_MIN_BOX_VALUE ? 0n : fee;
}

/**
 * The least that leaves at least `net` once `feeOn` takes its fee, of at most `share` over `of`,
 * rounded down or waived.
 */
export function leastGross(
  net: bigint,
  { share, of }: { share: bigint; of: bigint },
  feeOn: (gross: bigint) => bigint
): bigint {
  // no smaller amount leaves `net` when `net` itself pays no fee
  if (feeOn(net) === 0n) return net;

  // leaves enough at the full share; rounding and waivers may let a unit or two less do
  const keep = of - share;
  let gross = (net * of + keep - 1n) / keep;
  while (gross - 1n - feeOn(gross - 1n) >= net) gross--;
  return gross;
}

/** The least ERG that leaves at least `net` once the service fee is taken out. */
function grossOf(net: bigint): bigint {
  return leastGross(net, SERVICE_FEE, serviceFeeOn);
}

type Trade = Pick<SwapQuote, "fromTokenId" | "amountIn" | "txFee">;

/** Trades through one pool, quoted at the box it was read from, its service fee included. */
export function poolVenue(pool: ErgPool): SwapVenue {
  /**
   * What the pool takes and pays for the swapper's `amountIn`, the service fee, and what reaches
   * the swapper once that and the network fee are out of the ERG side.
   */
  function forward({ fromTokenId, amountIn, txFee }: Trade) {
    const buying = fromTokenId === ERG_TOKEN_ID;
    const direction: SwapDirection = buying ? "ergToToken" : "tokenToErg";
    const tooSmall = { failure: "tooSmall" as const };

    const afterNetworkFee = buying ? amountIn - txFee : amountIn;
    if (afterNetworkFee <= 0n) return tooSmall;
    const serviceIn = buying ? serviceFeeOn(afterNetworkFee) : 0n;
    const poolIn = afterNetworkFee - serviceIn;

    const poolOut = pool.quote(direction, poolIn);
    if (typeof poolOut === "string") return { failure: poolOut };
    if (buying) return { direction, poolIn, poolOut, service: serviceIn, amountOut: poolOut };

    const service = serviceFeeOn(poolOut);
    const amountOut = poolOut - service - txFee;
    // a sale the fees eat up would cost ERG instead of paying it
    if (amountOut <= 0n) return tooSmall;
    return { direction, poolIn, poolOut, service, amountOut };
  }

  const venue: SwapVenue = {
    id: pool.id,
    kind: pool.kind,
    name: pool.name,
    requiresV3: pool.requiresV3,
    pairs: [[ERG_TOKEN_ID, pool.tokenId]],

    quote(request) {
      const pair = ergPair(request);
      if (pair?.tokenId !== pool.tokenId) return;

      let amountIn = request.amountIn;
      if (request.amountOut !== undefined) {
        // a wanted output is never too small for a pool: one unit out has a price
        const input = pair.buying
          ? pool.quoteInput("ergToToken", request.amountOut)
          : pool.quoteInput("tokenToErg", grossOf(request.amountOut + request.txFee));
        if (input === undefined) return "tooLarge";
        amountIn = pair.buying ? grossOf(input) + request.txFee : input;
      }
      if (amountIn === undefined) return;

      const trade = forward({ ...request, amountIn });
      if ("failure" in trade) return request.amountOut === undefined ? trade.failure : "tooLarge";
      return { ...request, venue, amountIn, amountOut: trade.amountOut };
    },

    plugin(quote, { recipient, txFee }) {
      const trade = forward({ ...quote, txFee });
      if ("failure" in trade) throw new Error("The pool can't make this trade");

      const { direction, poolIn, poolOut, service } = trade;
      const swap = pool.plugin({ direction, amountIn: poolIn, amountOut: poolOut, recipient });
      return (context) => {
        swap(context);
        if (service > 0n) context.addOutputs(new OutputBuilder(service, SERVICE_FEE.address));
        context.setFee(txFee);
      };
    },

    fees(quote) {
      const trade = forward(quote);
      if ("failure" in trade) return [];

      const { direction, poolIn, poolOut } = trade;
      const fees: SwapFee[] = [
        { kind: "pool", ...pool.fee({ direction, amountIn: poolIn, amountOut: poolOut }) }
      ];

      const share = trade.service > 0n ? Number(SERVICE_FEE.share) / Number(SERVICE_FEE.of) : 0;
      fees.push({ kind: "service", share, nanoErgs: trade.service });
      return fees;
    },

    priceImpact(quote) {
      const trade = forward(quote);
      if ("failure" in trade) return;
      return pool.priceImpact(trade.direction, trade.poolIn);
    }
  };
  return venue;
}
