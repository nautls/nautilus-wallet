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

/**
 * The amount nearest the request's that some venue fills, on the side the request sets: the
 * least for a request the venues find too small, the most for one they find too large. Undefined
 * when no venue giving that reason fills any amount past it.
 */
export function fillLimit(
  request: SwapRequest,
  venues: readonly SwapVenue[],
  reason: NoRouteReason
): bigint | undefined {
  const amount = request.amountOut ?? request.amountIn;
  if (amount <= 0n) return;

  let limit: bigint | undefined;
  for (const venue of venues) {
    const answer = (value: bigint) => answerAt(venue, request, value);
    if (answer(amount) !== reason) continue;

    const found = reason === "tooSmall" ? leastFill(answer, amount) : mostFill(answer, amount);
    if (found === undefined) continue;
    if (limit === undefined || (reason === "tooSmall" ? found < limit : found > limit)) {
      limit = found;
    }
  }
  return limit;
}

type Answer = "fills" | NoRouteReason | undefined;

/** The highest amount a transaction can carry: a signed 64-bit long. */
const MAX_AMOUNT = 2n ** 63n - 1n;

/** What the venue answers for the request set to `value`, judged as `scan` judges it. */
function answerAt(venue: SwapVenue, request: SwapRequest, value: bigint): Answer {
  const wanted = request.amountOut !== undefined;
  const quote = venue.quote(
    wanted ? { ...request, amountOut: value } : { ...request, amountIn: value }
  );
  if (typeof quote !== "object") return quote;
  return !wanted || quote.amountOut >= value ? "fills" : undefined;
}

/**
 * The least amount above `tooSmall` that fills. A venue's answers run from too small, through
 * fills, to too large as the amount grows: the search doubles past the too small ones, then
 * bisects for the first that isn't, which may be too large already.
 */
function leastFill(answer: (value: bigint) => Answer, tooSmall: bigint): bigint | undefined {
  let low = tooSmall;
  let high = tooSmall * 2n;
  while (answer(high) === "tooSmall") {
    if (high > MAX_AMOUNT) return;
    low = high;
    high *= 2n;
  }

  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    if (answer(mid) === "tooSmall") low = mid;
    else high = mid;
  }
  return answer(high) === "fills" ? high : undefined;
}

/** The most below `tooLarge` that fills: as `leastFill`, halving down the too large ones. */
function mostFill(answer: (value: bigint) => Answer, tooLarge: bigint): bigint | undefined {
  let high = tooLarge;
  let low = tooLarge / 2n;
  while (answer(low) === "tooLarge") {
    if (low <= 1n) return;
    high = low;
    low /= 2n;
  }

  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    if (answer(mid) === "tooLarge") high = mid;
    else low = mid;
  }
  return answer(low) === "fills" ? low : undefined;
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
