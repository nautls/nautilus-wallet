import type { NoRouteReason, SwapQuote, SwapRequest, SwapVenue } from "./venue";

export type { NoRouteReason, SwapQuote as SwapRoute, SwapRequest, SwapVenue };

/**
 * Every venue's quote for the request, best first: the one paying the most for `amountIn`, or
 * taking the least for at least `amountOut`.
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

  routes.sort(wanted === undefined ? byMostOut : byLeastIn);
  return { routes, reasons };
}

function byMostOut(a: SwapQuote, b: SwapQuote) {
  return a.amountOut === b.amountOut ? 0 : a.amountOut > b.amountOut ? -1 : 1;
}

function byLeastIn(a: SwapQuote, b: SwapQuote) {
  return a.amountIn === b.amountIn ? 0 : a.amountIn < b.amountIn ? -1 : 1;
}
