import { ensureUTxOBigInt } from "@fleet-sdk/common";
import { SColl, SLong } from "@fleet-sdk/serializer";
import type { BoxView, ConfirmedBox } from "@hergmes/sdk";
import { describe, expect, it } from "vitest";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { ERGODEX_POOL_TEMPLATE, LITHOS_POOL_TEMPLATE } from "../dexPools";
import { assetRates, findPools, poolRates } from "./assetPricingService";

const HEIGHT = 100_000;

const ERG = 10n ** 9n;
const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const RSN = "8b08cdd5449a9592a9e79711d7d79249d7a03c535d17efaee83e216e80a44c4b";
const LIT = "c1980d829988229516430a47a5eca376060b6ce859616db0936e78ab25cb6de7";

let nextId = 0;
function box(value: bigint, assets: [string, bigint][], registers = {}) {
  return {
    inclusionHeight: HEIGHT - 10,
    boxId: (nextId++).toString(16).padStart(64, "0"),
    transactionId: "b".repeat(64),
    index: 0,
    value: value.toString(),
    ergoTree: "",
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
    {
      R4: "04ca0f"
    }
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
    {
      R6: SColl(SLong, pending).toHex()
    }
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

/** ERG per whole token, from the given boxes of each template. */
function rates(ergoDex: TestBox[] = [], lithos: TestBox[] = []) {
  const views = new Map([
    [ERGODEX_POOL_TEMPLATE, view(ergoDex)],
    [LITHOS_POOL_TEMPLATE, view(lithos)]
  ]);

  return poolRates(findPools(views, HEIGHT), (id) => DECIMALS.get(id));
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
        { ...ergoDexPool(9_000n * ERG, RSN, 1_000n), additionalRegisters: {} }
      ],
      [
        lithosPool(9_000n * ERG, LIT, 1_000n, [0n, 1_000n]),
        { ...lithosPool(9_000n * ERG, LIT, 1_000n, [0n, 0n]), additionalRegisters: {} }
      ]
    );

    expect(prices.size).toBe(0);
  });

  it("ignores pools nobody traded with for a month", () => {
    const prices = rates([
      { ...ergoDexPool(9_000n * ERG, SIGUSD, 100_000n), inclusionHeight: HEIGHT - 21_601 },
      { ...ergoDexPool(6_000n * ERG, SIGUSD, 100_000n), inclusionHeight: HEIGHT - 21_600 }
    ]);

    expect(prices.get(SIGUSD)).toBe(6);
  });

  it("leaves out tokens with no known decimals", () => {
    const pools = findPools(
      new Map([[ERGODEX_POOL_TEMPLATE, view([ergoDexPool(6_000n * ERG, SIGUSD, 100_000n)])]]),
      HEIGHT
    );

    expect(poolRates(pools, () => undefined).size).toBe(0);
  });

  it("values ERG and each token in fiat", () => {
    expect(assetRates(2, new Map([[SIGUSD, 6]]))).toEqual(
      new Map([
        [ERG_TOKEN_ID, { erg: 1, fiat: 2 }],
        [SIGUSD, { erg: 6, fiat: 12 }]
      ])
    );
  });
});
