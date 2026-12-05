import type { Amount, Base58String, Box, ErgoTreeHex } from "@fleet-sdk/common";
import { OutputBuilder, SAFE_MIN_BOX_VALUE, type FleetPlugin } from "@fleet-sdk/core";
import { parse } from "@fleet-sdk/serializer";

/**
 * ErgoDEX v1 ERG/token pool, constants included. Matching the whole tree, not only the template,
 * pins the fee denominator and storage rent the quotes below assume.
 */
export const ERGODEX_N2T_POOL_TREE =
  "1999030f0400040204020404040405feffffffffffffffff0105feffffffffffffffff01050004d00f040004000406050005000580dac409d819d601b2a5730000d602e4c6a70404d603db63087201d604db6308a7d605b27203730100d606b27204730200d607b27203730300d608b27204730400d6099973058c720602d60a999973068c7205027209d60bc17201d60cc1a7d60d99720b720cd60e91720d7307d60f8c720802d6107e720f06d6117e720d06d612998c720702720fd6137e720c06d6147308d6157e721206d6167e720a06d6177e720906d6189c72117217d6199c72157217d1ededededededed93c27201c2a793e4c672010404720293b27203730900b27204730a00938c7205018c720601938c7207018c72080193b17203730b9593720a730c95720e929c9c721072117e7202069c7ef07212069a9c72137e7214067e9c720d7e72020506929c9c721372157e7202069c7ef0720d069a9c72107e7214067e9c72127e7202050695ed720e917212730d907216a19d721872139d72197210ed9272189c721672139272199c7216721091720b730e";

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
  // pool NFT, LP token, then the pool's token
  if (box.ergoTree !== ERGODEX_N2T_POOL_TREE || box.assets.length !== 3) return;

  const feeNum = parse<unknown>(box.additionalRegisters.R4 ?? "", "safe");
  if (typeof feeNum !== "number" || feeNum <= 0 || feeNum > Number(FEE_DENOM)) return;

  const nanoErgs = BigInt(box.value);
  const { tokenId, amount } = box.assets[2];
  const tokenAmount = BigInt(amount);
  if (nanoErgs <= MIN_STORAGE_RENT || tokenAmount <= 0n) return;

  return { box, tokenId, nanoErgs, tokenAmount, feeNum: BigInt(feeNum) };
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

  const toErg = direction === "tokenToErg";
  const reserveIn = toErg ? pool.tokenAmount : pool.nanoErgs;
  const reserveOut = toErg ? pool.nanoErgs : pool.tokenAmount;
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

  const toErg = direction === "tokenToErg";
  const reserveIn = toErg ? pool.tokenAmount : pool.nanoErgs;
  const reserveOut = toErg ? pool.nanoErgs : pool.tokenAmount;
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
