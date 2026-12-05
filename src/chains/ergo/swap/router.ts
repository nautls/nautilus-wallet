import { CoinType, SigmaUSDBank } from "@fleet-sdk/ageusd-plugin";
import { SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { bankAllows, coinTypeOf, ergAmountFor, mintableFor } from "@/dapps/sigma-usd/quotes";
import { quoteSwap, type ErgoDexPool, type SwapDirection } from "./ergoDex";

export type SwapRequest = {
  fromTokenId: string;
  toTokenId: string;
  /** In the base units of the sold asset. */
  amountIn: bigint;
  /** In nanoERG. The same for every route, so it only rules out trades it would eat up. */
  txFee: bigint;
};

export type SwapSources = {
  pools: readonly ErgoDexPool[];
  bank?: SigmaUSDBank;
};

type RouteBase = { direction: SwapDirection; amountIn: bigint; amountOut: bigint };

export type SwapRoute =
  | (RouteBase & { kind: "ergodex"; pool: ErgoDexPool })
  | (RouteBase & { kind: "sigmausd"; bank: SigmaUSDBank; coin: CoinType });

/**
 * Every route that can fill the request, best first. Outputs are compared net of the network
 * fee, which every route pays once: SigmaUSD's protocol and UI fees are in its quote, and each
 * pool's fee is in its own.
 */
export function quoteRoutes(request: SwapRequest, sources: SwapSources): SwapRoute[] {
  const { fromTokenId, toTokenId, amountIn } = request;
  if (amountIn <= 0n || fromTokenId === toTokenId) return [];

  const direction: SwapDirection | undefined =
    fromTokenId === ERG_TOKEN_ID
      ? "ergToToken"
      : toTokenId === ERG_TOKEN_ID
        ? "tokenToErg"
        : undefined;
  if (!direction) return [];

  const tokenId = direction === "ergToToken" ? toTokenId : fromTokenId;
  const routes: SwapRoute[] = [];

  for (const pool of sources.pools) {
    if (pool.tokenId !== tokenId) continue;

    const amountOut = quoteSwap(pool, direction, amountIn);
    if (amountOut !== undefined)
      routes.push({ kind: "ergodex", pool, direction, amountIn, amountOut });
  }

  const coin = coinTypeOf(tokenId);
  if (sources.bank && coin) {
    const route = quoteBank(sources.bank, coin, direction, amountIn, request.txFee);
    if (route) routes.push(route);
  }

  return routes.sort((a, b) =>
    a.amountOut === b.amountOut ? 0 : a.amountOut > b.amountOut ? -1 : 1
  );
}

export function bestRoute(request: SwapRequest, sources: SwapSources): SwapRoute | undefined {
  return quoteRoutes(request, sources)[0];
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
