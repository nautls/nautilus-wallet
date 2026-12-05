import { CoinType, SigmaUSDBank } from "@fleet-sdk/ageusd-plugin";
import { SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { bankAllows, coinTypeOf, ergAmountFor, mintableFor } from "@/dapps/sigma-usd/quotes";
import { quoteSwap, quoteSwapInput, type ErgoDexPool, type SwapDirection } from "./ergoDex";

/**
 * A swap of the sold asset for the bought one, set by what is sold (`amountIn`) or by what is
 * bought (`amountOut`), in each asset's base units.
 */
export type SwapRequest = {
  fromTokenId: string;
  toTokenId: string;
  /** In nanoERG. The same for every route, so it only rules out trades it would eat up. */
  txFee: bigint;
} & ({ amountIn: bigint; amountOut?: undefined } | { amountOut: bigint; amountIn?: undefined });

export type SwapSources = {
  pools: readonly ErgoDexPool[];
  bank?: SigmaUSDBank;
};

type RouteBase = { direction: SwapDirection; amountIn: bigint; amountOut: bigint };

export type SwapRoute =
  | (RouteBase & { kind: "ergodex"; pool: ErgoDexPool })
  | (RouteBase & { kind: "sigmausd"; bank: SigmaUSDBank; coin: CoinType });

/**
 * Every route that can fill the request, best first: the one paying the most for `amountIn`, or
 * taking the least for at least `amountOut`. Amounts are compared net of the network fee, which
 * every route pays once: SigmaUSD's protocol and UI fees are in its quote, and each pool's fee is
 * in its own.
 */
export function quoteRoutes(request: SwapRequest, sources: SwapSources): SwapRoute[] {
  const { fromTokenId, toTokenId, amountOut: wanted } = request;
  const amount = wanted ?? request.amountIn;
  if (amount <= 0n || fromTokenId === toTokenId) return [];

  const direction: SwapDirection | undefined =
    fromTokenId === ERG_TOKEN_ID
      ? "ergToToken"
      : toTokenId === ERG_TOKEN_ID
        ? "tokenToErg"
        : undefined;
  if (!direction) return [];

  const tokenId = direction === "ergToToken" ? toTokenId : fromTokenId;
  const routes: SwapRoute[] = [];
  // a route found for an output is quoted forward again, so its amounts are the ones a tx makes
  const add = (route: SwapRoute | undefined) => {
    if (route && (wanted === undefined || route.amountOut >= wanted)) routes.push(route);
  };

  for (const pool of sources.pools) {
    if (pool.tokenId !== tokenId) continue;

    const amountIn =
      wanted === undefined ? request.amountIn : quoteSwapInput(pool, direction, wanted);
    if (amountIn === undefined) continue;

    const amountOut = quoteSwap(pool, direction, amountIn);
    if (amountOut !== undefined) add({ kind: "ergodex", pool, direction, amountIn, amountOut });
  }

  const coin = coinTypeOf(tokenId);
  if (sources.bank && coin) {
    const bank = sources.bank;
    const amountIn =
      wanted === undefined ? request.amountIn : bankInputFor(bank, coin, direction, wanted);
    if (amountIn !== undefined) add(quoteBank(bank, coin, direction, amountIn, request.txFee));
  }

  return routes.sort(wanted === undefined ? byMost("amountOut") : byLeast("amountIn"));
}

export function bestRoute(request: SwapRequest, sources: SwapSources): SwapRoute | undefined {
  return quoteRoutes(request, sources)[0];
}

function byMost(key: "amountOut") {
  return (a: SwapRoute, b: SwapRoute) => (a[key] === b[key] ? 0 : a[key] > b[key] ? -1 : 1);
}

function byLeast(key: "amountIn") {
  return (a: SwapRoute, b: SwapRoute) => (a[key] === b[key] ? 0 : a[key] < b[key] ? -1 : 1);
}

function quoteBank(
  bank: SigmaUSDBank,
  coin: CoinType,
  direction: SwapDirection,
  amountIn: bigint,
  txFee: bigint
): SwapRoute | undefined {
  if (direction === "ergToToken") {
    if (!bankAllows(bank, "buy", coin)) return;

    const amountOut = mintableFor(bank, coin, amountIn, 0n);
    if (amountOut <= 0n || !bank.canMint(amountOut, coin)) return;
    return { kind: "sigmausd", bank, coin, direction, amountIn, amountOut };
  }

  if (!bankAllows(bank, "sell", coin) || !bank.canRedeem(amountIn, coin)) return;

  const amountOut = ergAmountFor(bank, "redeeming", coin, amountIn, 0n);
  // the bank pays the network fee out of the redeemed ERG
  if (amountOut - txFee < SAFE_MIN_BOX_VALUE) return;
  return { kind: "sigmausd", bank, coin, direction, amountIn, amountOut };
}

/** The least the bank takes to pay at least `amountOut`, net of its fees. */
function bankInputFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  direction: SwapDirection,
  amountOut: bigint
): bigint | undefined {
  if (direction === "ergToToken") return ergAmountFor(bank, "minting", coin, amountOut, 0n);

  // redeeming pays whole coins' worth, so search the fewest coins that pay enough
  const pays = (coins: bigint) => ergAmountFor(bank, "redeeming", coin, coins, 0n) >= amountOut;
  let high = 1n;
  while (!pays(high)) {
    high *= 2n;
    if (high > bank.circulatingStableCoins + bank.circulatingReserveCoins) return;
  }

  let low = high / 2n + 1n;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (pays(mid)) high = mid;
    else low = mid + 1n;
  }
  return high;
}
