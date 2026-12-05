import type { Amount, Box } from "@fleet-sdk/common";
import { SLong } from "@fleet-sdk/serializer";
import { describe, expect, it } from "vitest";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { createBank, mintableFor } from "@/dapps/sigma-usd/quotes";
import snapshot from "../../../../tests/e2e/fixtures/data/sigmausd.json";
import { parseN2TPool, quoteSwap, type ErgoDexPool } from "./ergoDex";
import poolBox from "./fixtures/ergoDexSigUsdPool.json";
import { bestRoute, noRouteReason, quoteRoutes, type SwapRequest } from "./router";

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
    assets: [nft, lp, { tokenId, amount: tokens }]
  };
  const parsed = parseN2TPool(box);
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

function buy(tokenId: string, nanoErgs: bigint): SwapRequest {
  return { fromTokenId: ERG_TOKEN_ID, toTokenId: tokenId, amountIn: nanoErgs, txFee: TX_FEE };
}

function sell(tokenId: string, amount: bigint): SwapRequest {
  return { fromTokenId: tokenId, toTokenId: ERG_TOKEN_ID, amountIn: amount, txFee: TX_FEE };
}

describe("bestRoute", () => {
  it("takes the pool when it pays more than the bank", () => {
    const cheap = pool(100_000n * ERG, (200_000n * ERG) / PRICE);
    const route = bestRoute(buy(SIGUSD, 10n * ERG), { pools: [cheap], bank });

    expect(route).toMatchObject({ kind: "ergodex", pool: cheap });
    expect(route?.amountOut).toBe(quoteSwap(cheap, "ergToToken", 10n * ERG));
    expect(route?.amountOut).toBeGreaterThan(mintableFor(bank, "stable", 10n * ERG, 0n));
  });

  it("takes the bank when it pays more than the pool", () => {
    expect(Number(bank.reserveRatio)).toBeGreaterThan(400);
    const dear = pool(100_000n * ERG, (50_000n * ERG) / PRICE);
    const route = bestRoute(buy(SIGUSD, 10n * ERG), { pools: [dear], bank });

    expect(route).toMatchObject({ kind: "sigmausd", coin: "stable" });
    expect(route?.amountOut).toBe(mintableFor(bank, "stable", 10n * ERG, 0n));
  });

  it("takes the pool that pays the most", () => {
    const shallow = pool(1_000n * ERG, (2_000n * ERG) / PRICE, SIGUSD, "1");
    const deep = pool(100_000n * ERG, (200_000n * ERG) / PRICE, SIGUSD, "2");
    const route = bestRoute(buy(SIGUSD, 100n * ERG), { pools: [shallow, deep] });

    expect(route).toMatchObject({ kind: "ergodex", pool: deep });
  });

  it("compares redemptions net of the network fee", () => {
    const dear = pool(100_000n * ERG, (200_000n * ERG) / PRICE);
    const routes = quoteRoutes(sell(SIGUSD, 10_000n), { pools: [dear], bank });

    expect(routes.map((r) => r.kind)).toEqual(["sigmausd", "ergodex"]);
    expect(routes[0].amountOut).toBe(bank.getRedeemingAmountFor(10_000n, "stable", "total", 0n));
  });

  it("leaves out the bank when the reserve ratio blocks the trade", () => {
    // ERG at a fraction of the snapshot's price puts the reserve ratio under 400%
    const low = bankAt(10_000_000_000n);
    expect(quoteRoutes(buy(SIGUSD, 10n * ERG), { pools: [], bank: low })).toEqual([]);
    expect(quoteRoutes(sell(SIGRSV, 100n), { pools: [], bank: low })).toEqual([]);
    expect(bestRoute(buy(SIGRSV, 10n * ERG), { pools: [], bank: low })).toMatchObject({
      kind: "sigmausd",
      coin: "reserve"
    });
  });

  it("only routes through the bank for its own coins", () => {
    const other = pool(1_000n * ERG, 1_000_000n, OTHER_TOKEN);
    const routes = quoteRoutes(buy(OTHER_TOKEN, ERG), { pools: [other], bank });

    expect(routes.map((r) => r.kind)).toEqual(["ergodex"]);
  });

  it("finds nothing for pairs without ERG or without a pool", () => {
    const sources = { pools: [pool(1_000n * ERG, 1_000_000n)], bank };
    expect(bestRoute({ ...buy(SIGUSD, ERG), fromTokenId: SIGRSV }, sources)).toBeUndefined();
    expect(bestRoute(buy(OTHER_TOKEN, ERG), sources)).toBeUndefined();
    expect(bestRoute(buy(SIGUSD, 0n), sources)).toBeUndefined();
  });

  it("refuses redemptions the network fee would eat up", () => {
    expect(quoteRoutes(sell(SIGRSV, 1n), { pools: [], bank })).toEqual([]);
  });
});

describe("bestRoute for an output", () => {
  function want(fromTokenId: string, toTokenId: string, amountOut: bigint): SwapRequest {
    return { fromTokenId, toTokenId, amountOut, txFee: TX_FEE };
  }

  it("takes the route asking the least, and pays at least what's wanted", () => {
    const cheap = pool(100_000n * ERG, (200_000n * ERG) / PRICE);
    const dear = pool(100_000n * ERG, (50_000n * ERG) / PRICE, SIGUSD, "2");

    const viaPool = bestRoute(want(ERG_TOKEN_ID, SIGUSD, 1_000n), { pools: [cheap, dear], bank });
    expect(viaPool).toMatchObject({ kind: "ergodex", pool: cheap });
    expect(viaPool?.amountOut).toBeGreaterThanOrEqual(1_000n);

    const viaBank = bestRoute(want(ERG_TOKEN_ID, SIGUSD, 1_000n), { pools: [dear], bank });
    expect(viaBank).toMatchObject({ kind: "sigmausd", amountOut: 1_000n });
    expect(viaBank?.amountIn).toBe(bank.getMintingCostFor(1_000n, "stable", "total", 0n));
  });

  it("redeems the fewest coins that pay enough", () => {
    const wanted = 3n * ERG + 12_345n;
    const route = bestRoute(want(SIGUSD, ERG_TOKEN_ID, wanted), { pools: [], bank });

    expect(route).toMatchObject({ kind: "sigmausd" });
    const coins = route?.amountIn ?? 0n;
    expect(route?.amountOut).toBeGreaterThanOrEqual(wanted);
    expect(bank.getRedeemingAmountFor(coins - 1n, "stable", "total", 0n)).toBeLessThan(wanted);
  });

  it("finds nothing past what the sources hold", () => {
    const shallow = pool(1_000n * ERG, 1_000n);
    expect(bestRoute(want(ERG_TOKEN_ID, OTHER_TOKEN, 1n), { pools: [shallow], bank })).toBe(
      undefined
    );
    expect(bestRoute(want(ERG_TOKEN_ID, SIGUSD, 1_000n), { pools: [shallow] })).toBeUndefined();
  });
});

describe("noRouteReason", () => {
  it("tells when the amount is too small", () => {
    const sources = { pools: [pool(1_000n * ERG, 1_000_000n)], bank };
    // too little ERG to buy one cent from the pool or the bank
    expect(noRouteReason(buy(SIGUSD, 1_000n), sources)).toBe("tooSmall");
    expect(noRouteReason(sell(SIGRSV, 1n), { pools: [], bank })).toBe("tooSmall");
  });

  it("tells when the amount is too large", () => {
    const shallow = pool(20_000_000n, 100n, OTHER_TOKEN);
    expect(noRouteReason(sell(OTHER_TOKEN, 1_000n), { pools: [shallow] })).toBe("tooLarge");
    expect(
      noRouteReason(
        { fromTokenId: ERG_TOKEN_ID, toTokenId: OTHER_TOKEN, amountOut: 100n, txFee: TX_FEE },
        { pools: [shallow] }
      )
    ).toBe("tooLarge");
  });

  it("tells nothing when a route exists, none trades the pair, or the sources disagree", () => {
    const sources = { pools: [pool(1_000n * ERG, 1_000_000n)], bank };
    expect(noRouteReason(buy(SIGUSD, ERG), sources)).toBeUndefined();
    expect(noRouteReason(buy(OTHER_TOKEN, ERG), sources)).toBeUndefined();

    // the pool can't pay a cent for it, and the bank can't mint that many
    const tooFew = pool(1_000_000n * ERG, 1n);
    expect(noRouteReason(buy(SIGUSD, 1n), { pools: [tooFew] })).toBe("tooSmall");
    const huge = 10n ** 9n * ERG;
    expect(noRouteReason(buy(SIGUSD, huge), { pools: [], bank })).toBe("tooLarge");
    expect(noRouteReason(buy(SIGUSD, huge), { pools: [tooFew], bank })).toBeUndefined();
  });
});
