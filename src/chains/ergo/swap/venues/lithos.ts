import { ErgoUnsignedInput, OutputBuilder, SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { SBigInt, SByte, SColl, SLong } from "@fleet-sdk/serializer";
import { FEE_DENOM, LITHOS_MIN_RENT, type LithosPool } from "@/chains/ergo/dex/lithos";
import { isV3ErgoTree } from "@/chains/ergo/transaction/blindSigning";
import { curveFor, curveImpact, curveIn, curveOut } from "./curve";
import { leastGross, poolVenue, type SwapDirection } from "./pool";
import type { SwapVenue } from "../venue";

/** The fixed-point scale of the fee-per-share accumulators in R7 and R8. */
const ACC_SCALE = 10n ** 27n;
/** The context var that picks the pool's spending path, and the one that swaps. */
const OP_VAR = 0;
const OP_SWAP = 0;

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
