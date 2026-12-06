import type { Amount, Base58String, Box, ErgoTreeHex } from "@fleet-sdk/common";
import { OutputBuilder, SAFE_MIN_BOX_VALUE, type FleetPlugin } from "@fleet-sdk/core";
import { parse } from "@fleet-sdk/serializer";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { ERGODEX_POOL_TEMPLATE, parseErgoDexPool } from "@/chains/ergo/dexPools";
import { IMPLEMENTOR_FEE } from "@/dapps/sigma-usd/quotes";
import { ergPair, type SwapFee, type SwapQuote, type SwapVenue } from "./venue";

/**
 * ErgoDEX v1 ERG/token pool, constants included. Matching the whole tree, not only the template,
 * pins the fee denominator and storage rent the quotes below assume.
 */
export const ERGODEX_N2T_POOL_TREE =
  "1999030f0400040204020404040405feffffffffffffffff0105feffffffffffffffff01050004d00f040004000406050005000580dac409" +
  ERGODEX_POOL_TEMPLATE;

const FEE_DENOM = 1000n;
/** The pool contract requires its successor to hold more than this. */
const MIN_STORAGE_RENT = 10_000_000n;

export type SwapDirection = "ergToToken" | "tokenToErg";

export type ErgoDexPool = {
  box: Box<Amount>;
  tokenId: string;
  nanoErgs: bigint;
  tokenAmount: bigint;
  /** The share of the input the pool trades with, over 1000. The rest is the pool's fee. */
  feeNum: bigint;
};

export function parseN2TPool(box: Box<Amount>): ErgoDexPool | undefined {
  if (box.ergoTree !== ERGODEX_N2T_POOL_TREE) return;
  const reserves = parseErgoDexPool(box);
  if (!reserves || reserves.nanoErgs <= MIN_STORAGE_RENT) return;

  const feeNum = parse<unknown>(box.additionalRegisters.R4 ?? "", "safe");
  if (typeof feeNum !== "number" || feeNum <= 0 || feeNum > Number(FEE_DENOM)) return;

  return { box, ...reserves, feeNum: BigInt(feeNum) };
}

/** The pool's reserves of what it takes and of what it pays. */
function reservesFor(pool: ErgoDexPool, direction: SwapDirection): [bigint, bigint] {
  return direction === "tokenToErg"
    ? [pool.tokenAmount, pool.nanoErgs]
    : [pool.nanoErgs, pool.tokenAmount];
}

/**
 * The most the pool pays for `amountIn`, rounded down as the contract's bound requires. Undefined
 * when the trade can't be made: nothing out, or a pool left without its storage rent.
 */
export function quoteSwap(
  pool: ErgoDexPool,
  direction: SwapDirection,
  amountIn: bigint
): bigint | undefined {
  const out = maxOut(pool, direction, amountIn);
  if (out <= 0n) return;
  if (direction === "tokenToErg" && pool.nanoErgs - out <= MIN_STORAGE_RENT) return;
  return out;
}

/** Why `quoteSwap` has no quote: too little in to pay a unit out, or so much it drains the pool. */
export function swapFailure(
  pool: ErgoDexPool,
  direction: SwapDirection,
  amountIn: bigint
): "tooSmall" | "tooLarge" {
  return maxOut(pool, direction, amountIn) <= 0n ? "tooSmall" : "tooLarge";
}

function maxOut(pool: ErgoDexPool, direction: SwapDirection, amountIn: bigint): bigint {
  if (amountIn <= 0n) return 0n;

  const [reserveIn, reserveOut] = reservesFor(pool, direction);
  return (reserveOut * amountIn * pool.feeNum) / (reserveIn * FEE_DENOM + amountIn * pool.feeNum);
}

/**
 * The least the pool takes to pay at least `amountOut`: the bound `quoteSwap` rounds down,
 * solved for the input and rounded up. Undefined when the pool can't pay that much.
 */
export function quoteSwapInput(
  pool: ErgoDexPool,
  direction: SwapDirection,
  amountOut: bigint
): bigint | undefined {
  if (amountOut <= 0n) return;

  const [reserveIn, reserveOut] = reservesFor(pool, direction);
  if (amountOut >= reserveOut) return;

  const numerator = amountOut * reserveIn * FEE_DENOM;
  const denominator = pool.feeNum * (reserveOut - amountOut);
  const amountIn = (numerator + denominator - 1n) / denominator;

  // the same limits as a trade quoted the other way
  return quoteSwap(pool, direction, amountIn) === undefined ? undefined : amountIn;
}

export type ErgoDexSwap = {
  direction: SwapDirection;
  amountIn: bigint;
  amountOut: bigint;
  recipient: Base58String | ErgoTreeHex;
};

/**
 * Spends the pool directly: its successor must be the first output. Bought tokens go to
 * `recipient`; bought ERG is left over for the change, so even an amount too small for a box of
 * its own can be sold, and the caller must send the change to the seller.
 */
export function ErgoDexSwapPlugin(pool: ErgoDexPool, swap: ErgoDexSwap): FleetPlugin {
  const { direction, amountIn, amountOut, recipient } = swap;
  const toErg = direction === "tokenToErg";
  const [nft, lp] = pool.box.assets;

  const successor = new OutputBuilder(
    toErg ? pool.nanoErgs - amountOut : pool.nanoErgs + amountIn,
    pool.box.ergoTree
  )
    .addTokens([
      nft,
      lp,
      {
        tokenId: pool.tokenId,
        amount: toErg ? pool.tokenAmount + amountIn : pool.tokenAmount - amountOut
      }
    ])
    .setAdditionalRegisters({ R4: pool.box.additionalRegisters.R4 as string });

  return ({ addInputs, addOutputs }) => {
    addInputs(pool.box);
    addOutputs(successor, { index: 0 });
    if (!toErg) {
      addOutputs(
        new OutputBuilder(SAFE_MIN_BOX_VALUE, recipient).addTokens({
          tokenId: pool.tokenId,
          amount: amountOut
        })
      );
    }
  };
}

/**
 * The wallet's fee on ErgoDEX swaps, on the ERG side of the trade: out of what the buyer spends
 * or what the seller gets. Waived when it couldn't fill a box of its own.
 */
export const SERVICE_FEE = { share: 1n, of: 100n, address: IMPLEMENTOR_FEE.address };

export function serviceFeeOn(nanoErgs: bigint): bigint {
  const fee = (nanoErgs * SERVICE_FEE.share) / SERVICE_FEE.of;
  return fee < SAFE_MIN_BOX_VALUE ? 0n : fee;
}

/** The least ERG that leaves at least `net` once the service fee is taken out. */
function grossOf(net: bigint): bigint {
  // under the waiver nothing is taken, and over it no smaller amount leaves enough
  if (serviceFeeOn(net) === 0n) return net;

  const keep = SERVICE_FEE.of - SERVICE_FEE.share;
  let gross = (net * SERVICE_FEE.of + keep - 1n) / keep;
  while (gross - 1n - serviceFeeOn(gross - 1n) >= net) gross--;
  return gross;
}

type Trade = Pick<SwapQuote, "fromTokenId" | "amountIn" | "txFee">;

/** Trades through one pool, quoted at its current reserves, its service fee included. */
export function ergoDexVenue(pool: ErgoDexPool): SwapVenue {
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

    const poolOut = quoteSwap(pool, direction, poolIn);
    if (poolOut === undefined) return { failure: swapFailure(pool, direction, poolIn) };
    if (buying) return { direction, poolIn, poolOut, service: serviceIn, amountOut: poolOut };

    const service = serviceFeeOn(poolOut);
    const amountOut = poolOut - service - txFee;
    // a sale the fees eat up would cost ERG instead of paying it
    if (amountOut <= 0n) return tooSmall;
    return { direction, poolIn, poolOut, service, amountOut };
  }

  const venue: SwapVenue = {
    id: pool.box.assets[0].tokenId,
    kind: "ergodex",
    name: "ErgoDEX",
    pairs: [[ERG_TOKEN_ID, pool.tokenId]],

    quote(request) {
      const pair = ergPair(request);
      if (pair?.tokenId !== pool.tokenId) return;

      let amountIn = request.amountIn;
      if (request.amountOut !== undefined) {
        // a wanted output is never too small for a pool: one unit out has a price
        const input = pair.buying
          ? quoteSwapInput(pool, "ergToToken", request.amountOut)
          : quoteSwapInput(pool, "tokenToErg", grossOf(request.amountOut + request.txFee));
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
      const swap = ErgoDexSwapPlugin(pool, {
        direction,
        amountIn: poolIn,
        amountOut: poolOut,
        recipient
      });
      return (context) => {
        swap(context);
        if (service > 0n) context.addOutputs(new OutputBuilder(service, SERVICE_FEE.address));
        context.setFee(txFee);
      };
    },

    fees(quote) {
      const trade = forward(quote);
      if ("failure" in trade) return [];

      const buying = trade.direction === "ergToToken";
      const fees: SwapFee[] = [
        {
          kind: "pool",
          share: Number(FEE_DENOM - pool.feeNum) / Number(FEE_DENOM),
          // when selling, the fee is taken in the token: what it costs is the ERG it would fetch
          nanoErgs: buying
            ? (trade.poolIn * (FEE_DENOM - pool.feeNum)) / FEE_DENOM
            : maxOut({ ...pool, feeNum: FEE_DENOM }, "tokenToErg", trade.poolIn) - trade.poolOut
        }
      ];

      if (trade.service > 0n) {
        const share = Number(SERVICE_FEE.share) / Number(SERVICE_FEE.of);
        const waivedBelow = (SAFE_MIN_BOX_VALUE * SERVICE_FEE.of) / SERVICE_FEE.share;
        fees.push({ kind: "service", share, nanoErgs: trade.service, waivedBelow });
      }
      return fees;
    },

    priceImpact(quote) {
      const trade = forward(quote);
      if ("failure" in trade) return;
      const [reserveIn] = reservesFor(pool, trade.direction);
      // from the curve itself, as the output rounded down to the token's last unit would count
      // that rounding as impact: a large share of a trade worth a few units
      const tradedIn = Number(trade.poolIn) * Number(pool.feeNum);
      return tradedIn / (Number(reserveIn) * Number(FEE_DENOM) + tradedIn);
    }
  };
  return venue;
}
