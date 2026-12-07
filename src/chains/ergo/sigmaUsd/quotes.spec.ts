import { SLong } from "@fleet-sdk/serializer";
import { describe, expect, it } from "vitest";
import snapshot from "../../../../tests/e2e/fixtures/data/sigmausd.json";
import { SIGSRV_INFO, SIGUSD_INFO } from "./metadata";
import {
  bankAllows,
  coinTypeOf,
  createBank,
  ergAmountFor,
  implementorFeeOn,
  mintableFor
} from "./quotes";

const ERG = 1_000_000_000n;
const TX_FEE = 2_200_000n;

/** The snapshot's bank with the oracle at `rate` nanoERG per USD cent. */
function bankAt(rate?: bigint) {
  const oracle = rate
    ? {
        ...snapshot.oracle,
        additionalRegisters: { ...snapshot.oracle.additionalRegisters, R4: SLong(rate).toHex() }
      }
    : snapshot.oracle;
  return createBank(snapshot.bank, oracle);
}

describe("implementorFeeOn", () => {
  it("takes 0.22%, waived when it couldn't fill a box", () => {
    expect(implementorFeeOn(1_000_000_000n)).toBe(2_200_000n);
    expect(implementorFeeOn(454_545_455n)).toBe(1_000_000n);
    expect(implementorFeeOn(454_545_454n)).toBe(0n);
  });
});

describe("coinTypeOf", () => {
  it("maps the protocol's tokens", () => {
    expect(coinTypeOf(SIGUSD_INFO.tokenId)).toBe("stable");
    expect(coinTypeOf(SIGSRV_INFO.tokenId)).toBe("reserve");
    expect(coinTypeOf("00".repeat(32))).toBeUndefined();
  });
});

describe("mintableFor", () => {
  it.each(["stable", "reserve"] as const)("mints as many %s coins as the ERG pays for", (coin) => {
    const bank = bankAt();
    const budget = 10n * ERG;
    const coins = mintableFor(bank, coin, budget, TX_FEE);

    expect(coins).toBeGreaterThan(0n);
    expect(ergAmountFor(bank, "minting", coin, coins, TX_FEE)).toBeLessThanOrEqual(budget);
    expect(ergAmountFor(bank, "minting", coin, coins + 1n, TX_FEE)).toBeGreaterThan(budget);
  });

  it.each([undefined, 500_000_000n, 20_000_000n])("never goes over budget at rate %s", (rate) => {
    const bank = bankAt(rate);
    for (const coin of ["stable", "reserve"] as const) {
      for (let budget = ERG / 10n; budget < 3n * ERG; budget += 1_234_567n) {
        const coins = mintableFor(bank, coin, budget, TX_FEE);
        expect(ergAmountFor(bank, "minting", coin, coins, TX_FEE)).toBeLessThanOrEqual(budget);
        expect(ergAmountFor(bank, "minting", coin, coins + 1n, TX_FEE)).toBeGreaterThan(budget);
      }
    }
  });
});

describe("bankAllows", () => {
  it("follows the reserve ratio limits", () => {
    // ERG at a fraction of the snapshot's price puts the reserve ratio under 400%
    const low = bankAt(10_000_000_000n);
    expect(Number(low.reserveRatio)).toBeLessThan(400);
    expect(bankAllows(low, "buy", "stable")).toBe(false);
    expect(bankAllows(low, "sell", "stable")).toBe(true);
    expect(bankAllows(low, "sell", "reserve")).toBe(false);
    expect(bankAllows(low, "buy", "reserve")).toBe(true);

    const high = bankAt(1_000_000n);
    expect(Number(high.reserveRatio)).toBeGreaterThan(800);
    expect(bankAllows(high, "buy", "stable")).toBe(true);
    expect(bankAllows(high, "sell", "reserve")).toBe(true);
    expect(bankAllows(high, "buy", "reserve")).toBe(false);
  });
});
