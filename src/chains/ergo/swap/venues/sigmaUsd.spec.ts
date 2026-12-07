import { SLong } from "@fleet-sdk/serializer";
import { describe, expect, it } from "vitest";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { createBank } from "@/chains/ergo/sigmaUsd/quotes";
import snapshot from "../../../../../tests/e2e/fixtures/data/sigmausd.json";
import { sigmaUsdVenue } from "./sigmaUsd";

const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const ERG = 1_000_000_000n;

// at this ERG price the reserve ratio is about 500%, enough to mint SigUSD
const bank = createBank(snapshot.bank, {
  ...snapshot.oracle,
  additionalRegisters: { ...snapshot.oracle.additionalRegisters, R4: SLong(20_000_000n).toHex() }
});
const venue = sigmaUsdVenue(bank);

describe("sigmaUsdVenue", () => {
  it("tells the bank's reserve ratio", () => {
    expect(venue.reserveRatio).toEqual({
      current: Number(bank.reserveRatio) / 100,
      min: 4,
      max: 8
    });
    expect(venue.reserveRatio?.current).toBeGreaterThan(4);
  });

  it("tells the bank's protocol and service fees in ERG", () => {
    const quote = venue.quote({
      fromTokenId: ERG_TOKEN_ID,
      toTokenId: SIGUSD,
      amountIn: 10n * ERG,
      txFee: 0n
    });
    if (typeof quote !== "object") throw new Error("no quote");

    const [protocol, service] = venue.fees(quote);
    expect(protocol).toMatchObject({ kind: "protocol", share: 0.02 });
    expect(service).toMatchObject({ kind: "service", share: 0.0022 });
    // the bank's base cost has its protocol fee in, a 2% share of the rest
    const base = bank.getMintingCostFor(quote.amountOut, "stable", "base", 0n);
    expect(protocol.nanoErgs * 50n).toBe(base - protocol.nanoErgs);
    expect(base + service.nanoErgs).toBe(
      bank.getMintingCostFor(quote.amountOut, "stable", "total", 0n)
    );
  });

  it("waives the service fee when it couldn't fill a box", () => {
    const quote = venue.quote({
      fromTokenId: ERG_TOKEN_ID,
      toTokenId: SIGUSD,
      amountIn: ERG / 10n,
      txFee: 0n
    });
    if (typeof quote !== "object") throw new Error("no quote");

    expect(venue.fees(quote)[1]).toEqual({ kind: "service", share: 0, nanoErgs: 0n });
    expect(bank.getMintingCostFor(quote.amountOut, "stable", "total", 0n)).toBe(
      bank.getMintingCostFor(quote.amountOut, "stable", "base", 0n)
    );
  });
});
