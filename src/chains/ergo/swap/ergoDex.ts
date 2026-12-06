import type { Amount, Box } from "@fleet-sdk/common";
import { OutputBuilder, SAFE_MIN_BOX_VALUE, type FleetPlugin } from "@fleet-sdk/core";
import { parse } from "@fleet-sdk/serializer";
import { ERGODEX_N2T_POOL_TREE, parseErgoDexPool } from "@/chains/ergo/dexPools";
import { curveFor, curveImpact, curveIn, curveOut } from "./curve";
import { poolVenue, type PoolSwap, type SwapDirection } from "./poolVenue";
import type { SwapVenue } from "./venue";

export const FEE_DENOM = 1000n;
/** The pool contract requires its successor to hold more than this. */
export const MIN_STORAGE_RENT = 10_000_000n;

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

function curve(pool: ErgoDexPool, direction: SwapDirection, feeNum = pool.feeNum) {
  return curveFor(pool, direction, feeNum, FEE_DENOM);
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
  const out = curveOut(curve(pool, direction), amountIn);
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
  return curveOut(curve(pool, direction), amountIn) <= 0n ? "tooSmall" : "tooLarge";
}

/** The least the pool takes to pay at least `amountOut`, or undefined when it can't. */
export function quoteSwapInput(
  pool: ErgoDexPool,
  direction: SwapDirection,
  amountOut: bigint
): bigint | undefined {
  const amountIn = curveIn(curve(pool, direction), amountOut);
  // the same limits as a trade quoted the other way
  if (amountIn === undefined || quoteSwap(pool, direction, amountIn) === undefined) return;
  return amountIn;
}

/** Spends the pool directly, as `ErgPool.plugin` does: its successor must be the first output. */
export function ErgoDexSwapPlugin(pool: ErgoDexPool, swap: PoolSwap): FleetPlugin {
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

/** Trades through one pool, quoted at its current reserves, its service fee included. */
export function ergoDexVenue(pool: ErgoDexPool): SwapVenue {
  return poolVenue({
    id: pool.box.assets[0].tokenId,
    kind: "ergodex",
    name: "ErgoDEX",
    tokenId: pool.tokenId,
    quote: (direction, amountIn) =>
      quoteSwap(pool, direction, amountIn) ?? swapFailure(pool, direction, amountIn),
    quoteInput: (direction, amountOut) => quoteSwapInput(pool, direction, amountOut),
    plugin: (swap) => ErgoDexSwapPlugin(pool, swap),

    fee({ direction, amountIn, amountOut }) {
      return {
        share: Number(FEE_DENOM - pool.feeNum) / Number(FEE_DENOM),
        // when selling, the fee is taken in the token: what it costs is the ERG it would fetch
        nanoErgs:
          direction === "ergToToken"
            ? (amountIn * (FEE_DENOM - pool.feeNum)) / FEE_DENOM
            : curveOut(curve(pool, direction, FEE_DENOM), amountIn) - amountOut
      };
    },

    priceImpact: (direction, amountIn) => curveImpact(curve(pool, direction), amountIn)
  });
}
