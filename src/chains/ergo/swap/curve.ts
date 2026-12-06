import type { PoolReserves } from "@/chains/ergo/dexPools";
import type { SwapDirection } from "./poolVenue";

/**
 * One side of a constant-product pool's trade: its reserves of what it takes and of what it
 * pays, and the share of the input it trades with, `feeNum` over `denom`.
 */
export type Curve = { reserveIn: bigint; reserveOut: bigint; feeNum: bigint; denom: bigint };

export function curveFor(
  pool: PoolReserves,
  direction: SwapDirection,
  feeNum: bigint,
  denom: bigint
): Curve {
  return direction === "tokenToErg"
    ? { reserveIn: pool.tokenAmount, reserveOut: pool.nanoErgs, feeNum, denom }
    : { reserveIn: pool.nanoErgs, reserveOut: pool.tokenAmount, feeNum, denom };
}

/** The most the curve pays for `amountIn`, rounded down as the pool contracts' bound requires. */
export function curveOut({ reserveIn, reserveOut, feeNum, denom }: Curve, amountIn: bigint) {
  if (amountIn <= 0n) return 0n;
  return (reserveOut * amountIn * feeNum) / (reserveIn * denom + amountIn * feeNum);
}

/**
 * The least the curve takes to pay at least `amountOut`: its bound solved for the input and
 * rounded up. Undefined when it can't pay that much.
 */
export function curveIn(
  { reserveIn, reserveOut, feeNum, denom }: Curve,
  amountOut: bigint
): bigint | undefined {
  if (amountOut <= 0n || amountOut >= reserveOut) return;

  const numerator = amountOut * reserveIn * denom;
  const denominator = feeNum * (reserveOut - amountOut);
  return (numerator + denominator - 1n) / denominator;
}

/**
 * How much less than the current price `amountIn` gets, fees aside. From the curve itself, as
 * the output rounded down to the token's last unit would count that rounding as impact: a large
 * share of a trade worth a few units.
 */
export function curveImpact({ reserveIn, feeNum, denom }: Curve, amountIn: bigint): number {
  const tradedIn = Number(amountIn) * Number(feeNum);
  return tradedIn / (Number(reserveIn) * Number(denom) + tradedIn);
}
