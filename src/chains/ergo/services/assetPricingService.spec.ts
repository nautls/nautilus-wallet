import { ensureUTxOBigInt } from "@fleet-sdk/common";
import { SColl, SInt, SLong, SShort } from "@fleet-sdk/serializer";
import type { BoxView, ConfirmedBox } from "@hergmes/sdk";
import { describe, expect, it, vi } from "vitest";
import { ERGODEX_N2T_POOL_TREE, parseErgoDexPool } from "../dex/ergoDex";
import litBox from "../swap/venues/fixtures/lithosLitPool.json";
import {
  ERGODEX_POOLS_KEY,
  LITHOS_POOLS_KEY,
  poolFinder,
  poolRates,
  wholeTokenRate
} from "./assetPricingService";

vi.mock("../dex/ergoDex", async (actual) => {
  const module = await actual<typeof import("../dex/ergoDex")>();
  return { ...module, parseErgoDexPool: vi.fn(module.parseErgoDexPool) };
});

const HEIGHT = 100_000;

const ERG = 10n ** 9n;
const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const RSN = "8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b";
const LIT = "c1980d829988229516430a47a5eca376060b6ce859616db0936e78ab25cb6de7";

let nextId = 0;
function box(
  value: bigint,
  assets: [string, bigint][],
  registers: Record<string, string> = {},
  ergoTree = ""
) {
  return {
    inclusionHeight: HEIGHT - 10,
    boxId: (nextId++).toString(16).padStart(64, "0"),
    transactionId: "b".repeat(64),
    index: 0,
    value: value.toString(),
    ergoTree,
    creationHeight: 1,
    assets: assets.map(([tokenId, amount]) => ({ tokenId, amount: amount.toString() })),
    additionalRegisters: registers
  };
}

function ergoDexPool(nanoErgs: bigint, tokenId: string, amount: bigint) {
  return box(
    nanoErgs,
    [
      ["a".repeat(64), 1n],
      ["c".repeat(64), 1000n],
      [tokenId, amount]
    ],
    { R4: SInt(997).toHex() },
    ERGODEX_N2T_POOL_TREE
  );
}

function lithosPool(nanoErgs: bigint, tokenId: string, amount: bigint, pending: [bigint, bigint]) {
  return box(
    nanoErgs,
    [
      ["d".repeat(64), 1n],
      [tokenId, amount],
      ["e".repeat(64), 1000n]
    ],
    { ...litBox.additionalRegisters, R6: SColl(SLong, pending).toHex() },
    litBox.ergoTree
  );
}

type TestBox = ReturnType<typeof box>;

const DECIMALS = new Map([
  [SIGUSD, 2],
  [RSN, 3],
  [LIT, 6]
]);

function view(boxes: TestBox[]): BoxView {
  const confirmed = boxes.map((b) => ensureUTxOBigInt(b) as ConfirmedBox);
  return {
    lastChange: { height: HEIGHT, headerId: "f".repeat(64) },
    confirmed,
    pending: [],
    spendable: confirmed
  };
}

/** ERG per whole token, from the given boxes of each DEX. */
function rates(ergoDex: TestBox[] = [], lithos: TestBox[] = []) {
  const views = new Map([
    [ERGODEX_POOLS_KEY, view(ergoDex)],
    [LITHOS_POOLS_KEY, view(lithos)]
  ]);

  const units = poolRates(poolFinder()(views));
  return new Map([...units].map(([id, rate]) => [id, wholeTokenRate(rate, DECIMALS.get(id)!)]));
}

describe("token prices from DEX pools", () => {
  it("prices a token in ERG per whole token, scaled by its decimals", () => {
    // 6,000 ERG against 1,000.00 SigUSD
    expect(rates([ergoDexPool(6_000n * ERG, SIGUSD, 100_000n)])).toEqual(new Map([[SIGUSD, 6]]));
  });

  it("keeps each token's deepest pool across DEXes", () => {
    const prices = rates(
      [ergoDexPool(2_000n * ERG, RSN, 1_000_000n), ergoDexPool(5_000n * ERG, RSN, 1_000_000n)],
      [lithosPool(4_000n * ERG, RSN, 1_000_000n, [0n, 0n])]
    );

    expect(prices.get(RSN)).toBe(5);
  });

  it("leaves Lithos pending fees out of its reserves", () => {
    const prices = rates([], [lithosPool(2_001n * ERG, LIT, 1_000_500_000n, [1n * ERG, 500_000n])]);

    expect(prices.get(LIT)).toBe(2);
  });

  it("ignores shallow pools and boxes that aren't pools", () => {
    const prices = rates(
      [
        ergoDexPool(999n * ERG, SIGUSD, 100_000n),
        box(9_000n * ERG, [[RSN, 1_000n]]),
        { ...ergoDexPool(9_000n * ERG, RSN, 1_000n), additionalRegisters: {} },
        // a fee of a type the contract fails on: the pool can't be traded with
        {
          ...ergoDexPool(9_000n * ERG, RSN, 1_000n),
          additionalRegisters: { R4: SShort(997).toHex() }
        }
      ],
      [
        lithosPool(9_000n * ERG, LIT, 1_000n, [0n, 1_000n]),
        { ...lithosPool(9_000n * ERG, LIT, 1_000n, [0n, 0n]), additionalRegisters: {} }
      ]
    );

    expect(prices.size).toBe(0);
  });

  it("prices a token in nanoERG per unit, without its decimals", () => {
    const pools = poolFinder()(
      new Map([[ERGODEX_POOLS_KEY, view([ergoDexPool(6_000n * ERG, SIGUSD, 100_000n)])]])
    );

    expect(poolRates(pools)).toEqual(new Map([[SIGUSD, 60_000_000]]));
  });

  it("parses each box once across blocks, and forgets boxes that were spent", () => {
    const findPools = poolFinder();
    const kept = ergoDexPool(6_000n * ERG, SIGUSD, 100_000n);
    const spent = ergoDexPool(5_000n * ERG, RSN, 1_000_000n);
    const successor = ergoDexPool(5_000n * ERG, RSN, 2_000_000n);

    findPools(new Map([[ERGODEX_POOLS_KEY, view([kept, spent])]]));
    vi.mocked(parseErgoDexPool).mockClear();
    const pools = findPools(new Map([[ERGODEX_POOLS_KEY, view([kept, successor])]]));

    expect(vi.mocked(parseErgoDexPool).mock.calls.map(([box]) => box.boxId)).toEqual([
      successor.boxId
    ]);
    expect(pools.get(RSN)?.tokenAmount).toBe(2_000_000n);
    expect(pools.get(SIGUSD)?.tokenAmount).toBe(100_000n);

    // a box the last call didn't hold is parsed again
    vi.mocked(parseErgoDexPool).mockClear();
    findPools(new Map([[ERGODEX_POOLS_KEY, view([kept, spent])]]));
    expect(vi.mocked(parseErgoDexPool).mock.calls.map(([box]) => box.boxId)).toEqual([spent.boxId]);
  });

  it("converts a unit rate to ERG per whole token", () => {
    expect(wholeTokenRate(60_000_000, 2)).toBe(6);
    expect(wholeTokenRate(60_000_000, 0)).toBe(0.06);
  });
});
