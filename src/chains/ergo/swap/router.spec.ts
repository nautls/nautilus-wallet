import type { SigmaUSDBank } from "@fleet-sdk/ageusd-plugin";
import type { Amount, Box } from "@fleet-sdk/common";
import { SLong } from "@fleet-sdk/serializer";
import { describe, expect, it } from "vitest";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { createBank, mintableFor } from "@/chains/ergo/sigmaUsd/quotes";
import snapshot from "../../../../tests/e2e/fixtures/data/sigmausd.json";
import { parseErgoDexPool, type ErgoDexPool } from "@/chains/ergo/dex/ergoDex";
import { ergoDexVenue, quoteSwap } from "./venues/ergoDex";
import poolBox from "./venues/fixtures/ergoDexSigUsdPool.json";
import { bestRoute, fillLimit, noRouteReason, priceDifference, quoteRoutes } from "./router";
import { sigmaUsdVenue } from "./venues/sigmaUsd";
import type { NoRouteReason, SwapQuote, SwapRequest, SwapVenue } from "./venue";

const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const SIGRSV = "003bd19d0187117f130b62e1bcab0939929ff5c7709f843c5c4dd158949285d0";
const OTHER_TOKEN = "ab".repeat(32);
const ERG = 1_000_000_000n;
const TX_FEE = 1_100_000n;

/** A copy of the mainnet pool holding `nanoErgs` against `tokens` of `tokenId`. */
function pool(nanoErgs: bigint, tokens: bigint, tokenId = SIGUSD, id = "1"): ErgoDexPool {
  const [nft, lp] = poolBox.assets;
  const box: Box<Amount> = {
    ...poolBox,
    boxId: id.repeat(64),
    value: nanoErgs.toString(),
    assets: [{ ...nft, tokenId: id.repeat(64) }, lp, { tokenId, amount: tokens }]
  };
  const parsed = parseErgoDexPool(box);
  if (!parsed) throw new Error("not a pool");
  return parsed;
}

function bankAt(rate?: bigint) {
  const oracle = rate
    ? {
        ...snapshot.oracle,
        additionalRegisters: { ...snapshot.oracle.additionalRegisters, R4: SLong(rate).toHex() }
      }
    : snapshot.oracle;
  return createBank(snapshot.bank, oracle);
}

// the snapshot's reserve ratio is too low to mint SigUSD: at this ERG price it's about 500%
const bank = bankAt(20_000_000n);
// SigUSD at the bank's price in nanoERG per cent, to price test pools against it
const PRICE = bank.stableCoinPrice;

function venues(pools: ErgoDexPool[], withBank?: SigmaUSDBank): SwapVenue[] {
  return [...pools.map(ergoDexVenue), ...(withBank ? [sigmaUsdVenue(withBank)] : [])];
}

function through(pool: ErgoDexPool) {
  return { venue: { kind: "ergodex", id: pool.box.assets[0].tokenId } };
}

function buy(tokenId: string, nanoErgs: bigint): SwapRequest {
  return { fromTokenId: ERG_TOKEN_ID, toTokenId: tokenId, amountIn: nanoErgs, txFee: TX_FEE };
}

function sell(tokenId: string, amount: bigint): SwapRequest {
  return { fromTokenId: tokenId, toTokenId: ERG_TOKEN_ID, amountIn: amount, txFee: TX_FEE };
}

describe("routing across ErgoDEX and SigmaUSD", () => {
  it("takes the pool when it pays more than the bank", () => {
    const cheap = pool(100_000n * ERG, (200_000n * ERG) / PRICE);
    const route = bestRoute(buy(SIGUSD, 10n * ERG), venues([cheap], bank));

    expect(route).toMatchObject(through(cheap));
    // the network fee, then its service fee, come out of the ERG first
    const net = 10n * ERG - TX_FEE;
    expect(route?.amountOut).toBe(quoteSwap(cheap, "ergToToken", net - (net * 9n) / 1000n));
    expect(route?.amountOut).toBeGreaterThan(mintableFor(bank, "stable", 10n * ERG, TX_FEE));
  });

  it("takes the bank when it pays more than the pool", () => {
    expect(Number(bank.reserveRatio)).toBeGreaterThan(400);
    const dear = pool(100_000n * ERG, (50_000n * ERG) / PRICE);
    const route = bestRoute(buy(SIGUSD, 10n * ERG), venues([dear], bank));

    expect(route).toMatchObject({ venue: { kind: "sigmausd" }, toTokenId: SIGUSD });
    expect(route?.amountOut).toBe(mintableFor(bank, "stable", 10n * ERG, TX_FEE));
  });

  it("takes the pool that pays the most", () => {
    const shallow = pool(1_000n * ERG, (2_000n * ERG) / PRICE, SIGUSD, "1");
    const deep = pool(100_000n * ERG, (200_000n * ERG) / PRICE, SIGUSD, "2");
    const route = bestRoute(buy(SIGUSD, 100n * ERG), venues([shallow, deep]));

    expect(route).toMatchObject(through(deep));
  });

  it("compares what reaches the wallet", () => {
    const dear = pool(100_000n * ERG, (200_000n * ERG) / PRICE);
    const routes = quoteRoutes(sell(SIGUSD, 10_000n), venues([dear], bank));

    expect(routes.map((r) => r.venue.kind)).toEqual(["sigmausd", "ergodex"]);
    expect(routes[0].amountOut).toBe(
      bank.getRedeemingAmountFor(10_000n, "stable", "total", TX_FEE)
    );
  });

  it("leaves out the bank when the reserve ratio blocks the trade", () => {
    // ERG at a fraction of the snapshot's price puts the reserve ratio under 400%
    const low = bankAt(10_000_000_000n);
    expect(quoteRoutes(buy(SIGUSD, 10n * ERG), venues([], low))).toEqual([]);
    expect(quoteRoutes(sell(SIGRSV, 100n), venues([], low))).toEqual([]);
    expect(bestRoute(buy(SIGRSV, 10n * ERG), venues([], low))).toMatchObject({
      venue: { kind: "sigmausd" },
      toTokenId: SIGRSV
    });
  });

  it("only routes through the bank for its own coins", () => {
    const other = pool(1_000n * ERG, 1_000_000n, OTHER_TOKEN);
    const routes = quoteRoutes(buy(OTHER_TOKEN, ERG), venues([other], bank));

    expect(routes.map((r) => r.venue.kind)).toEqual(["ergodex"]);
  });

  it("finds nothing for pairs without ERG or without a pool", () => {
    const sources = venues([pool(1_000n * ERG, 1_000_000n)], bank);
    expect(bestRoute({ ...buy(SIGUSD, ERG), fromTokenId: SIGRSV }, sources)).toBeUndefined();
    expect(bestRoute(buy(OTHER_TOKEN, ERG), sources)).toBeUndefined();
    expect(bestRoute(buy(SIGUSD, 0n), sources)).toBeUndefined();
  });

  it("refuses redemptions the network fee would eat up", () => {
    expect(quoteRoutes(sell(SIGRSV, 1n), venues([], bank))).toEqual([]);
  });
});

describe("bestRoute for an output", () => {
  function want(fromTokenId: string, toTokenId: string, amountOut: bigint): SwapRequest {
    return { fromTokenId, toTokenId, amountOut, txFee: TX_FEE };
  }

  it("takes the route asking the least, and pays at least what's wanted", () => {
    const cheap = pool(100_000n * ERG, (200_000n * ERG) / PRICE);
    const dear = pool(100_000n * ERG, (50_000n * ERG) / PRICE, SIGUSD, "2");

    const viaPool = bestRoute(want(ERG_TOKEN_ID, SIGUSD, 1_000n), venues([cheap, dear], bank));
    expect(viaPool).toMatchObject(through(cheap));
    expect(viaPool?.amountOut).toBeGreaterThanOrEqual(1_000n);

    const viaBank = bestRoute(want(ERG_TOKEN_ID, SIGUSD, 1_000n), venues([dear], bank));
    expect(viaBank).toMatchObject({ venue: { kind: "sigmausd" }, amountOut: 1_000n });
    expect(viaBank?.amountIn).toBe(bank.getMintingCostFor(1_000n, "stable", "total", TX_FEE));
  });

  it("redeems the fewest coins that pay enough", () => {
    const wanted = 3n * ERG + 12_345n;
    const route = bestRoute(want(SIGUSD, ERG_TOKEN_ID, wanted), venues([], bank));

    expect(route).toMatchObject({ venue: { kind: "sigmausd" } });
    const coins = route?.amountIn ?? 0n;
    expect(route?.amountOut).toBeGreaterThanOrEqual(wanted);
    expect(bank.getRedeemingAmountFor(coins - 1n, "stable", "total", TX_FEE)).toBeLessThan(wanted);
  });

  it("finds nothing past what the sources hold", () => {
    const shallow = pool(1_000n * ERG, 1_000n);
    expect(bestRoute(want(ERG_TOKEN_ID, OTHER_TOKEN, 1n), venues([shallow], bank))).toBe(undefined);
    expect(bestRoute(want(ERG_TOKEN_ID, SIGUSD, 1_000n), venues([shallow]))).toBeUndefined();
  });
});

describe("noRouteReason", () => {
  it("tells when the amount is too small", () => {
    const sources = venues([pool(1_000n * ERG, 1_000_000n)], bank);
    // too little ERG to buy one cent from the pool or the bank
    expect(noRouteReason(buy(SIGUSD, 1_000n), sources)).toBe("tooSmall");
    expect(noRouteReason(sell(SIGRSV, 1n), venues([], bank))).toBe("tooSmall");
  });

  it("tells when the amount is too large", () => {
    const shallow = pool(20_000_000n, 100n, OTHER_TOKEN);
    expect(noRouteReason(sell(OTHER_TOKEN, 1_000n), venues([shallow]))).toBe("tooLarge");
    expect(
      noRouteReason(
        { fromTokenId: ERG_TOKEN_ID, toTokenId: OTHER_TOKEN, amountOut: 100n, txFee: TX_FEE },
        venues([shallow])
      )
    ).toBe("tooLarge");
  });

  it("tells nothing when a route exists, none trades the pair, or the sources disagree", () => {
    const sources = venues([pool(1_000n * ERG, 1_000_000n)], bank);
    expect(noRouteReason(buy(SIGUSD, ERG), sources)).toBeUndefined();
    expect(noRouteReason(buy(OTHER_TOKEN, ERG), sources)).toBeUndefined();

    // the pool can't pay a cent for it, and the bank can't mint that many
    const tooFew = pool(1_000_000n * ERG, 1n);
    expect(noRouteReason(buy(SIGUSD, 1n), venues([tooFew]))).toBe("tooSmall");
    const huge = 10n ** 9n * ERG;
    expect(noRouteReason(buy(SIGUSD, huge), venues([], bank))).toBe("tooLarge");
    expect(noRouteReason(buy(SIGUSD, huge), venues([tooFew], bank))).toBeUndefined();
  });
});

describe("fillLimit", () => {
  const fills = (request: SwapRequest, sources: SwapVenue[]) => !!bestRoute(request, sources);

  it("finds the least ERG that buys from a pool", () => {
    const sources = venues([pool(1_000n * ERG, 1_000_000n)]);
    const least = fillLimit(buy(SIGUSD, 1_000n), sources, "tooSmall");

    expect(least).toBeDefined();
    expect(fills(buy(SIGUSD, least!), sources)).toBe(true);
    expect(noRouteReason(buy(SIGUSD, least! - 1n), sources)).toBe("tooSmall");
  });

  it("finds the most a shallow pool takes or pays", () => {
    const shallow = pool(20_000_000n, 100n, OTHER_TOKEN);
    const sources = venues([shallow]);

    const most = fillLimit(sell(OTHER_TOKEN, 1_000n), sources, "tooLarge");
    expect(fills(sell(OTHER_TOKEN, most!), sources)).toBe(true);
    expect(noRouteReason(sell(OTHER_TOKEN, most! + 1n), sources)).toBe("tooLarge");

    const want = (amountOut: bigint): SwapRequest => ({
      fromTokenId: ERG_TOKEN_ID,
      toTokenId: OTHER_TOKEN,
      amountOut,
      txFee: TX_FEE
    });
    const mostOut = fillLimit(want(100n), sources, "tooLarge");
    expect(mostOut).toBe(99n);
    expect(fills(want(mostOut!), sources)).toBe(true);
  });

  it("finds the least SigRSV the bank redeems", () => {
    const sources = venues([], bank);
    const least = fillLimit(sell(SIGRSV, 1n), sources, "tooSmall");
    expect(fills(sell(SIGRSV, least!), sources)).toBe(true);
    expect(noRouteReason(sell(SIGRSV, least! - 1n), sources)).toBe("tooSmall");
  });

  /** A venue that fills from `min` to `max`, and says why it doesn't outside. */
  function between(min: bigint, max: bigint): SwapVenue {
    const venue: SwapVenue = {
      id: `${min}-${max}`,
      kind: "fake",
      pairs: [],
      quote: (request) => {
        const amount = request.amountIn ?? 0n;
        if (amount < min) return "tooSmall";
        if (amount > max) return "tooLarge";
        return { venue, ...request, amountIn: amount, amountOut: 1n };
      },
      plugin: () => () => undefined,
      name: "Fake",
      fees: () => []
    };
    return venue;
  }

  it("takes the nearest limit of the venues that give the reason", () => {
    const sources = [between(50n, 70n), between(30n, 40n), between(100n, 900n)];
    expect(fillLimit(sell(OTHER_TOKEN, 3n), sources, "tooSmall")).toBe(30n);
    expect(fillLimit(sell(OTHER_TOKEN, 10_000n), sources, "tooLarge")).toBe(900n);
  });

  it("finds nothing when no venue fills past the amount", () => {
    const never = { ...between(1n, 0n), quote: () => "tooSmall" as const };
    expect(fillLimit(sell(OTHER_TOKEN, 3n), [never], "tooSmall")).toBeUndefined();
    expect(fillLimit(sell(OTHER_TOKEN, 3n), [between(1n, 2n)], "tooSmall")).toBeUndefined();
    expect(fillLimit(sell(OTHER_TOKEN, 1n), [between(5n, 9n)], "tooLarge")).toBeUndefined();
  });
});

describe("router", () => {
  /** A venue that answers with a fixed quote or reason, at any amount. */
  function fake(
    answer: Partial<SwapQuote> | NoRouteReason | undefined,
    id = "fake",
    impact?: number,
    feeShares: number[] = []
  ): SwapVenue {
    const venue: SwapVenue = {
      id,
      kind: "fake",
      pairs: [],
      quote: (request) =>
        typeof answer === "object"
          ? { venue, ...request, amountIn: 0n, amountOut: 0n, ...answer }
          : answer,
      plugin: () => () => undefined,
      name: "Fake",
      fees: () => feeShares.map((share) => ({ kind: "pool", share, nanoErgs: 0n })),
      ...(impact !== undefined && { priceImpact: () => impact })
    };
    return venue;
  }

  const sellFor = (amountIn: bigint) => sell(OTHER_TOKEN, amountIn);
  const wantOut = (amountOut: bigint): SwapRequest => ({
    fromTokenId: ERG_TOKEN_ID,
    toTokenId: OTHER_TOKEN,
    amountOut,
    txFee: TX_FEE
  });

  it("ranks by the most out for an input and the least in for an output", () => {
    const a = fake({ amountIn: 10n, amountOut: 5n }, "a");
    const b = fake({ amountIn: 8n, amountOut: 7n }, "b");
    const c = fake({ amountIn: 9n, amountOut: 6n }, "c");

    expect(quoteRoutes(sellFor(10n), [a, b, c]).map((r) => r.venue.id)).toEqual(["b", "c", "a"]);
    expect(quoteRoutes(wantOut(5n), [a, b, c]).map((r) => r.venue.id)).toEqual(["b", "c", "a"]);
  });

  it("breaks a tie by the least price impact, counting none as zero", () => {
    // as a deep pool, a dust pool and the bank pay the same few cents for a small buy
    const dust = fake({ amountIn: 10n, amountOut: 5n }, "dust", 0.65);
    const deep = fake({ amountIn: 10n, amountOut: 5n }, "deep", 0.00001);
    const bank = fake({ amountIn: 10n, amountOut: 5n }, "bank");
    const order = (request: SwapRequest) =>
      quoteRoutes(request, [dust, deep, bank]).map((r) => r.venue.id);

    expect(order(sellFor(10n))).toEqual(["bank", "deep", "dust"]);
    expect(order(wantOut(5n))).toEqual(["bank", "deep", "dust"]);
  });

  it("drops quotes that pay less than the output wanted", () => {
    const short = fake({ amountIn: 1n, amountOut: 4n }, "short");
    const enough = fake({ amountIn: 9n, amountOut: 5n }, "enough");
    expect(bestRoute(wantOut(5n), [short, enough])?.venue.id).toBe("enough");
  });

  it("asks no venue about an empty amount or a token for itself", () => {
    const any = fake({ amountIn: 1n, amountOut: 1n });
    expect(bestRoute(sellFor(0n), [any])).toBeUndefined();
    expect(bestRoute({ ...sellFor(1n), toTokenId: OTHER_TOKEN }, [any])).toBeUndefined();
  });

  it("gives a reason only when every venue that answers agrees on it", () => {
    expect(noRouteReason(sellFor(1n), [fake("tooSmall"), fake(undefined)])).toBe("tooSmall");
    expect(noRouteReason(sellFor(1n), [fake("tooLarge"), fake("tooLarge")])).toBe("tooLarge");
    expect(noRouteReason(sellFor(1n), [fake("tooSmall"), fake("tooLarge")])).toBeUndefined();
    expect(noRouteReason(sellFor(1n), [fake(undefined)])).toBeUndefined();
    expect(noRouteReason(sellFor(1n), [fake("tooSmall"), fake({ amountOut: 1n })])).toBe(undefined);
  });

  it("adds each fee to the price impact as a share of what's left", () => {
    const quoteOf = (venue: SwapVenue) => bestRoute(sellFor(10n), [venue])!;

    expect(priceDifference(quoteOf(fake({ amountOut: 1n })))).toBe(0);
    expect(priceDifference(quoteOf(fake({ amountOut: 1n }, "a", 0.1)))).toBeCloseTo(0.1);
    expect(priceDifference(quoteOf(fake({ amountOut: 1n }, "a", undefined, [0.02])))).toBeCloseTo(
      0.02
    );
    expect(priceDifference(quoteOf(fake({ amountOut: 1n }, "a", 0.1, [0.01, 0.003])))).toBeCloseTo(
      1 - 0.9 * 0.99 * 0.997
    );
  });
});
