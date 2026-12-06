import type { Amount, Box } from "@fleet-sdk/common";
import { ErgoTree, ErgoUnsignedInput, OutputBuilder, SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { hex } from "@fleet-sdk/crypto";
import { decode, SBigInt, SByte, SColl, SLong } from "@fleet-sdk/serializer";
import { LITHOS_POOL_TEMPLATE, parseLithosPool } from "@/chains/ergo/dexPools";
import { isV3ErgoTree } from "@/chains/ergo/transaction/blindSigning";
import { curveFor, curveImpact, curveIn, curveOut } from "./curve";
import { leastGross, poolVenue, type SwapDirection } from "./poolVenue";
import type { SwapVenue } from "./venue";

const FEE_DENOM = 10_000n;
/** The pool contract requires its successor to hold more than this. */
export const LITHOS_MIN_RENT = 10_000_000n;
/** The pool's LP supply is this less the liquidity in R4. */
const LOCKED_LP = 0x7fff_ffff_ffff_ffffn;
/** The fixed-point scale of the fee-per-share accumulators in R7 and R8. */
const ACC_SCALE = 10n ** 27n;
/** The context var that picks the pool's spending path, and the one that swaps. */
const OP_VAR = 0;
const OP_SWAP = 0;

export type LithosPool = {
  box: Box<Amount>;
  tokenId: string;
  /** Reserves the pool trades with: what it holds less the fees it owes its vault. */
  nanoErgs: bigint;
  tokenAmount: bigint;
  pending: readonly [bigint, bigint];
  /** The share of the net input the curve trades with, over 10000. The rest stays in the pool. */
  feeNum: bigint;
  /** The share of the gross input set aside for the providers, over 10000, by what's sold. */
  ergFee: bigint;
  tokenFee: bigint;
  supply: bigint;
  acc: readonly [bigint, bigint];
};

/**
 * Anyone can deploy the pool template with constants of their own, so the swap path, which the
 * constants don't touch, is all that's trusted: the registers are checked to be what it reads.
 */
export function parseLithosSwapPool(box: Box<Amount>): LithosPool | undefined {
  if (BigInt(box.value) <= LITHOS_MIN_RENT) return;
  const reserves = parseLithosPool(box);
  if (!reserves || !hasPoolTemplate(box.ergoTree)) return;

  // read as the contract reads them: an SLong where it expects an SBigInt fails it, though both
  // decode to a bigint
  const regs = box.additionalRegisters;
  const liquidity = register<bigint>(regs.R4, "SLong");
  const fees = register<bigint[]>(regs.R5, "SColl[SLong]");
  const pending = register<bigint[]>(regs.R6, "SColl[SLong]");
  const accX = register<bigint>(regs.R7, "SBigInt");
  const accY = register<bigint>(regs.R8, "SBigInt");
  if (liquidity === undefined || accX === undefined || accY === undefined) return;
  if (fees?.length !== 3 || pending?.length !== 2) return;

  const [feeNum, ergFee, tokenFee] = fees;
  if (feeNum <= 0n || feeNum > FEE_DENOM) return;
  if (!isInputFee(ergFee) || !isInputFee(tokenFee)) return;

  if (pending[0] < 0n || pending[1] < 0n) return;

  const supply = LOCKED_LP - liquidity;
  if (supply <= 0n) return;

  return {
    box,
    ...reserves,
    pending: [pending[0], pending[1]],
    feeNum,
    ergFee,
    tokenFee,
    supply,
    acc: [accX, accY]
  };
}

function hasPoolTemplate(ergoTree: string): boolean {
  try {
    return hex.encode(new ErgoTree(ergoTree).template) === LITHOS_POOL_TEMPLATE;
  } catch {
    return false;
  }
}

function register<T>(value: string | undefined, type: string): T | undefined {
  try {
    const constant = decode<T>(value);
    return constant?.type.toString() === type ? constant.data : undefined;
  } catch {
    return;
  }
}

/** At the whole denominator, a fee would leave the curve nothing to trade. */
function isInputFee(fee: bigint): boolean {
  return fee >= 0n && fee < FEE_DENOM;
}

function curve(pool: LithosPool, direction: SwapDirection, feeNum = pool.feeNum) {
  return curveFor(pool, direction, feeNum, FEE_DENOM);
}

/** The providers' share of the gross input, over 10000, by what's sold. */
function providersFeeNum(pool: LithosPool, direction: SwapDirection): bigint {
  return direction === "ergToToken" ? pool.ergFee : pool.tokenFee;
}

/** What of the gross input goes to the providers, rounded down as the contract requires. */
function providersFee(pool: LithosPool, direction: SwapDirection, amountIn: bigint): bigint {
  return (amountIn * providersFeeNum(pool, direction)) / FEE_DENOM;
}

/**
 * The most the pool pays for `amountIn`. Too large when the successor would be left below its
 * storage rent or without ERG of its own beyond what it owes the vault.
 */
export function quoteLithosSwap(
  pool: LithosPool,
  direction: SwapDirection,
  amountIn: bigint
): bigint | "tooSmall" | "tooLarge" {
  const netIn = amountIn - providersFee(pool, direction, amountIn);
  const out = curveOut(curve(pool, direction), netIn);
  if (out <= 0n) return "tooSmall";
  if (direction === "tokenToErg") {
    if (out >= pool.nanoErgs || BigInt(pool.box.value) - out <= LITHOS_MIN_RENT) return "tooLarge";
  } else if (out >= pool.tokenAmount) {
    return "tooLarge";
  }
  return out;
}

/** The least the pool takes to pay at least `amountOut`, or undefined when it can't. */
export function quoteLithosSwapInput(
  pool: LithosPool,
  direction: SwapDirection,
  amountOut: bigint
): bigint | undefined {
  const netIn = curveIn(curve(pool, direction), amountOut);
  if (netIn === undefined) return;

  const rate = { share: providersFeeNum(pool, direction), of: FEE_DENOM };
  const amountIn = leastGross(netIn, rate, (gross) => providersFee(pool, direction, gross));
  // the same limits as a trade quoted the other way
  return typeof quoteLithosSwap(pool, direction, amountIn) === "bigint" ? amountIn : undefined;
}

export function lithosVenue(pool: LithosPool): SwapVenue {
  const [nft, tokenY, provToken] = pool.box.assets;

  return poolVenue({
    id: nft.tokenId,
    kind: "lithos",
    name: "LithosDex",
    requiresV3: isV3ErgoTree(pool.box.ergoTree),
    tokenId: pool.tokenId,
    quote: (direction, amountIn) => quoteLithosSwap(pool, direction, amountIn),
    quoteInput: (direction, amountOut) => quoteLithosSwapInput(pool, direction, amountOut),

    plugin({ direction, amountIn, amountOut, recipient }) {
      const buying = direction === "ergToToken";
      const owed = providersFee(pool, direction, amountIn);
      // the accumulator of the side paid in advances by its fee per share; the other holds still
      const advance = (owed * ACC_SCALE) / pool.supply;
      const [pendingX, pendingY] = pool.pending;
      const [accX, accY] = pool.acc;

      const successor = new OutputBuilder(
        buying ? BigInt(pool.box.value) + amountIn : BigInt(pool.box.value) - amountOut,
        pool.box.ergoTree
      )
        .addTokens([
          nft,
          {
            tokenId: pool.tokenId,
            amount: buying ? BigInt(tokenY.amount) - amountOut : BigInt(tokenY.amount) + amountIn
          },
          provToken
        ])
        .setAdditionalRegisters({
          R4: pool.box.additionalRegisters.R4 as string,
          R5: pool.box.additionalRegisters.R5 as string,
          R6: SColl(SLong, buying ? [pendingX + owed, pendingY] : [pendingX, pendingY + owed]),
          R7: SBigInt(buying ? accX + advance : accX),
          R8: SBigInt(buying ? accY : accY + advance)
        });

      const input = new ErgoUnsignedInput(pool.box).setContextExtension({
        [OP_VAR]: SByte(OP_SWAP)
      });

      return ({ addInputs, addOutputs }) => {
        // the contract requires the pool to be the first input
        addInputs(input);
        addOutputs(successor, { index: 0 });
        if (buying) {
          addOutputs(
            new OutputBuilder(SAFE_MIN_BOX_VALUE, recipient).addTokens({
              tokenId: pool.tokenId,
              amount: amountOut
            })
          );
        }
      };
    },

    fee({ direction, amountIn, amountOut }) {
      const owed = providersFee(pool, direction, amountIn);
      const kept = Number(pool.feeNum) / Number(FEE_DENOM);
      const providers = Number(providersFeeNum(pool, direction)) / Number(FEE_DENOM);
      return {
        share: 1 - kept * (1 - providers),
        // when selling, the fees are taken in the token: what they cost is the ERG it would fetch
        nanoErgs:
          direction === "ergToToken"
            ? owed + ((amountIn - owed) * (FEE_DENOM - pool.feeNum)) / FEE_DENOM
            : curveOut(curve(pool, direction, FEE_DENOM), amountIn) - amountOut
      };
    },

    priceImpact: (direction, amountIn) =>
      curveImpact(curve(pool, direction), amountIn - providersFee(pool, direction, amountIn))
  });
}
