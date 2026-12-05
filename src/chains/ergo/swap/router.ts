import { CoinType, SigmaUSDBank } from "@fleet-sdk/ageusd-plugin";
import { SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { bankAllows, coinTypeOf, ergAmountFor, mintableFor } from "@/dapps/sigma-usd/quotes";
import {
  quoteSwap,
  quoteSwapInput,
  swapFailure,
  type ErgoDexPool,
  type SwapDirection
} from "./ergoDex";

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

/** Why no route fills a request: every source that could have was off by the amount. */
export type NoRouteReason = "tooSmall" | "tooLarge";

/**
 * Every route that can fill the request, best first: the one paying the most for `amountIn`, or
 * taking the least for at least `amountOut`. Amounts are compared net of the network fee, which
 * every route pays once: SigmaUSD's protocol and UI fees are in its quote, and each pool's fee is
 * in its own.
 */
export function quoteRoutes(request: SwapRequest, sources: SwapSources): SwapRoute[] {
  return scan(request, sources).routes;
}

export function bestRoute(request: SwapRequest, sources: SwapSources): SwapRoute | undefined {
  return quoteRoutes(request, sources)[0];
}

/**
 * Whether a request no route fills would be filled by a smaller or a larger amount. Undefined
 * when there are routes, when no source trades the pair, or when sources disagree.
 */
export function noRouteReason(
  request: SwapRequest,
  sources: SwapSources
): NoRouteReason | undefined {
  const { routes, reasons } = scan(request, sources);
  return routes.length === 0 && reasons.size === 1 ? [...reasons][0] : undefined;
}

function scan(request: SwapRequest, sources: SwapSources) {
  const routes: SwapRoute[] = [];
  const reasons = new Set<NoRouteReason>();

  const { fromTokenId, toTokenId, amountOut: wanted } = request;
  const amount = wanted ?? request.amountIn;
  if (amount <= 0n || fromTokenId === toTokenId) return { routes, reasons };

  const direction: SwapDirection | undefined =
    fromTokenId === ERG_TOKEN_ID
      ? "ergToToken"
      : toTokenId === ERG_TOKEN_ID
        ? "tokenToErg"
        : undefined;
  if (!direction) return { routes, reasons };

  const tokenId = direction === "ergToToken" ? toTokenId : fromTokenId;
  // a route found for an output is quoted forward again, so its amounts are the ones a tx makes
  const add = (route: SwapRoute) => {
    if (wanted === undefined || route.amountOut >= wanted) routes.push(route);
  };

  for (const pool of sources.pools) {
    if (pool.tokenId !== tokenId) continue;

    const amountIn =
      wanted === undefined ? request.amountIn : quoteSwapInput(pool, direction, wanted);
    const amountOut = amountIn === undefined ? undefined : quoteSwap(pool, direction, amountIn);
    if (amountIn !== undefined && amountOut !== undefined) {
      add({ kind: "ergodex", pool, direction, amountIn, amountOut });
    } else {
      // a wanted output is never too small for a pool: one unit out has a price
      reasons.add(amountIn === undefined ? "tooLarge" : swapFailure(pool, direction, amountIn));
    }
  }

  const coin = coinTypeOf(tokenId);
  const bank = sources.bank;
  if (bank && coin && bankAllows(bank, direction === "ergToToken" ? "buy" : "sell", coin)) {
    const amountIn =
      wanted === undefined ? request.amountIn : bankInputFor(bank, coin, direction, wanted);
    const quote =
      amountIn === undefined
        ? "tooLarge"
        : quoteBank(bank, coin, direction, amountIn, request.txFee);
    if (typeof quote === "string") reasons.add(quote);
    else add(quote);
  }

  routes.sort(wanted === undefined ? byMost("amountOut") : byLeast("amountIn"));
  return { routes, reasons };
}

function byMost(key: "amountOut") {
  return (a: SwapRoute, b: SwapRoute) => (a[key] === b[key] ? 0 : a[key] > b[key] ? -1 : 1);
}

function byLeast(key: "amountIn") {
  return (a: SwapRoute, b: SwapRoute) => (a[key] === b[key] ? 0 : a[key] < b[key] ? -1 : 1);
}

/** Expects `bankAllows` to have been checked. */
function quoteBank(
  bank: SigmaUSDBank,
  coin: CoinType,
  direction: SwapDirection,
  amountIn: bigint,
  txFee: bigint
): SwapRoute | NoRouteReason {
  if (direction === "ergToToken") {
    const amountOut = mintableFor(bank, coin, amountIn, 0n);
    if (amountOut <= 0n) return "tooSmall";
    if (!bank.canMint(amountOut, coin)) return "tooLarge";
    return { kind: "sigmausd", bank, coin, direction, amountIn, amountOut };
  }

  if (!bank.canRedeem(amountIn, coin)) return "tooLarge";

  const amountOut = ergAmountFor(bank, "redeeming", coin, amountIn, 0n);
  // the bank pays the network fee out of the redeemed ERG, into a box of its own
  if (amountOut - txFee < SAFE_MIN_BOX_VALUE) return "tooSmall";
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
