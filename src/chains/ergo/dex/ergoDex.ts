import type { Amount, Box } from "@fleet-sdk/common";
import { ErgoAddress } from "@fleet-sdk/core";
import { register, type PoolReserves } from "./pools";

/**
 * ErgoDEX v1 ERG/token pool. Matching the whole tree, not only the template, pins
 * the fee denominator and storage rent the swap quotes assume.
 */
export const ERGODEX_N2T_POOL_TREE =
  "1999030f0400040204020404040405feffffffffffffffff0105feffffffffffffffff01050004d00f040004000406050005000580dac409d819d601b2a5730000d602e4c6a70404d603db63087201d604db6308a7d605b27203730100d606b27204730200d607b27203730300d608b27204730400d6099973058c720602d60a999973068c7205027209d60bc17201d60cc1a7d60d99720b720cd60e91720d7307d60f8c720802d6107e720f06d6117e720d06d612998c720702720fd6137e720c06d6147308d6157e721206d6167e720a06d6177e720906d6189c72117217d6199c72157217d1ededededededed93c27201c2a793e4c672010404720293b27203730900b27204730a00938c7205018c720601938c7207018c72080193b17203730b9593720a730c95720e929c9c721072117e7202069c7ef07212069a9c72137e7214067e9c720d7e72020506929c9c721372157e7202069c7ef0720d069a9c72107e7214067e9c72127e7202050695ed720e917212730d907216a19d721872139d72197210ed9272189c721672139272199c7216721091720b730e";

/** Every ErgoDEX ERG/token pool shares this address, as no constant names the pool. */
export const ERGODEX_N2T_POOL_ADDRESS = ErgoAddress.fromErgoTree(ERGODEX_N2T_POOL_TREE).encode();

export const FEE_DENOM = 1000n;
/** The pool contract requires its successor to hold more than this. */
export const MIN_STORAGE_RENT = 10_000_000n;

export type ErgoDexPool = PoolReserves & {
  box: Box<Amount>;
  /** The share of the input the pool trades with, over 1000. The rest is the pool's fee. */
  feeNum: bigint;
};

/**
 * Anyone can send a box to a pool contract, so a box without a pool's tokens and registers, as
 * the swap path reads them, is left out: it could neither be priced from nor traded with.
 */
export function parseErgoDexPool(box: Box<Amount>): ErgoDexPool | undefined {
  // pool NFT, LP token, then the pool's token
  if (box.ergoTree !== ERGODEX_N2T_POOL_TREE || box.assets.length !== 3) return;

  const feeNum = register<number>(box.additionalRegisters.R4, "SInt");
  if (feeNum === undefined || feeNum <= 0 || feeNum > Number(FEE_DENOM)) return;

  const { tokenId, amount } = box.assets[2];
  const nanoErgs = BigInt(box.value);
  const tokenAmount = BigInt(amount);
  if (nanoErgs <= MIN_STORAGE_RENT || tokenAmount <= 0n) return;

  return { box, tokenId, nanoErgs, tokenAmount, feeNum: BigInt(feeNum) };
}
