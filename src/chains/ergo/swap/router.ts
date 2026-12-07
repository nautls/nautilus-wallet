import type { NoRouteReason, SwapQuote, SwapRequest, SwapVenue } from "./venue";

/**
 * Every venue's quote for the request, best first: the one paying the most for `amountIn`, or
 * taking the least for at least `amountOut`, then the one moving its price the least.
 */
export function quoteRoutes(request: SwapRequest, venues: readonly SwapVenue[]): SwapQuote[] {
  return scan(request, venues).routes;
}

export function bestRoute(
  request: SwapRequest,
  venues: readonly SwapVenue[]
): SwapQuote | undefined {
  return quoteRoutes(request, venues)[0];
}

/**
 * Whether a request no venue fills would be filled by a smaller or a larger amount. Undefined
 * when some venue fills it, when none trades the pair, or when they disagree.
 */
export function noRouteReason(
  request: SwapRequest,
  venues: readonly SwapVenue[]
): NoRouteReason | undefined {
  const { routes, reasons } = scan(request, venues);
  return routes.length === 0 && reasons.size === 1 ? [...reasons][0] : undefined;
}

function scan(request: SwapRequest, venues: readonly SwapVenue[]) {
  const routes: SwapQuote[] = [];
  const reasons = new Set<NoRouteReason>();
  const wanted = request.amountOut;
  if ((wanted ?? request.amountIn) <= 0n || request.fromTokenId === request.toTokenId) {
    return { routes, reasons };
  }

  for (const venue of venues) {
    const quote = venue.quote(request);
    if (typeof quote === "string") reasons.add(quote);
    else if (quote && (wanted === undefined || quote.amountOut >= wanted)) routes.push(quote);
  }

  // a small trade in a token of few decimals rounds to the same amount through pools of any
  // depth: without this, a dust pool listed first would take it at a huge price impact
  const byAmount = wanted === undefined ? byMostOut : byLeastIn;
  routes.sort((a, b) => byAmount(a, b) || impactOf(a) - impactOf(b));
  return { routes, reasons };
}

function byMostOut(a: SwapQuote, b: SwapQuote) {
  return a.amountOut === b.amountOut ? 0 : a.amountOut > b.amountOut ? -1 : 1;
}

function byLeastIn(a: SwapQuote, b: SwapQuote) {
  return a.amountIn === b.amountIn ? 0 : a.amountIn < b.amountIn ? -1 : 1;
}

/**
 * How much less than the venue's current price the trade gets, its fees included but the network
 * fee: each fee and the price impact take their share of what the one before left.
 */
export function priceDifference(quote: SwapQuote): number {
  const kept = quote.venue
    .fees(quote)
    .reduce((left, fee) => left * (1 - fee.share), 1 - impactOf(quote));
  return 1 - kept;
}

function impactOf(quote: SwapQuote): number {
  return quote.venue.priceImpact?.(quote) ?? 0;
}
