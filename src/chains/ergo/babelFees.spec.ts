import { type BabelBox, BabelSwapPlugin, buildBabelContract } from "@fleet-sdk/babel-fees-plugin";
import type { Box } from "@fleet-sdk/common";
import { ErgoBox, ErgoTree, SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { hex } from "@fleet-sdk/crypto";
import { SGroupElement, SLong, SSigmaProp } from "@fleet-sdk/serializer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bn } from "@/common/bigNumber";
import {
  canCoverNanoErgs,
  fetchBabelBoxes,
  hasSufficientLiquidity,
  selectBestBabelBox
} from "./babelFees";

const mocks = vi.hoisted(() => ({
  spendable: [] as Box<bigint>[],
  keys: [] as unknown[]
}));

vi.mock("@/stores/relayStore", () => ({
  useRelayStore: () => ({
    readBoxes: async (key: unknown) => {
      mocks.keys.push(key);
      return { spendable: mocks.spendable };
    }
  })
}));

const TOKEN_A = "a".repeat(64);
const TOKEN_B = "b".repeat(64);
const OWNER_PK = hex.decode("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798");
const OWNER = SSigmaProp(SGroupElement(OWNER_PK)).toHex();

function babelBox(id: string, tokenId: string, rate: bigint, creationHeight = 100): Box<bigint> {
  return {
    boxId: id.repeat(64),
    transactionId: "f".repeat(64),
    index: 0,
    value: 1_000_000_000n,
    ergoTree: buildBabelContract(tokenId),
    creationHeight,
    assets: [],
    additionalRegisters: { R4: OWNER, R5: SLong(rate).toHex() }
  };
}

function makeBabelBox(options: {
  rate: bigint;
  value: bigint;
  creationHeight?: number;
  seed?: number;
}): BabelBox {
  const transactionId = (options.seed ?? 1).toString(16).padStart(64, "0");
  const candidate = {
    value: options.value,
    ergoTree: buildBabelContract(TOKEN_A),
    creationHeight: options.creationHeight ?? 1_000_000,
    assets: [],
    additionalRegisters: {
      R4: OWNER,
      R5: SLong(options.rate).toHex()
    }
  };

  return {
    ...candidate,
    boxId: new ErgoBox(candidate, transactionId, 0).boxId,
    transactionId,
    index: 0,
    value: candidate.value.toString()
  };
}

describe("fetchBabelBoxes", () => {
  beforeEach(() => {
    mocks.spendable = [];
    mocks.keys = [];
  });

  it("reads the Babel contract's template", async () => {
    await fetchBabelBoxes([TOKEN_A]);

    const template = hex.encode(new ErgoTree(buildBabelContract(TOKEN_B)).template);
    expect(mocks.keys).toEqual([{ template }]);
  });

  it("keeps the requested tokens' boxes at or above the price, oldest first", async () => {
    mocks.spendable = [
      babelBox("1", TOKEN_A, 1000n, 200),
      babelBox("2", TOKEN_B, 1000n),
      babelBox("3", TOKEN_A, 10n),
      babelBox("4", TOKEN_A, 2000n, 100),
      { ...babelBox("5", TOKEN_A, 1000n), additionalRegisters: {} }
    ];

    const boxes = await fetchBabelBoxes([TOKEN_A], bn(100));

    expect(boxes.map((b) => b.boxId[0])).toEqual(["4", "1"]);
  });

  it("excludes zero and negative rates even when no minimum price is given", async () => {
    mocks.spendable = [
      babelBox("1", TOKEN_A, 0n, 10),
      babelBox("2", TOKEN_A, -1n, 20),
      babelBox("3", TOKEN_A, 2000n, 40),
      babelBox("4", TOKEN_A, 1000n, 30)
    ];

    const boxes = await fetchBabelBoxes([TOKEN_A]);

    expect(boxes.map((b) => b.boxId[0])).toEqual(["4", "3"]);
  });
});

describe("selectBestBabelBox", () => {
  it("sorts Babel boxes numerically by rate instead of lexicographically", () => {
    const rate2 = makeBabelBox({ rate: 2n, value: 100_000_000n, seed: 1 });
    const rate10 = makeBabelBox({ rate: 10n, value: 100_000_000n, seed: 2 });
    const rate900 = makeBabelBox({ rate: 900n, value: 100_000_000n, seed: 3 });
    const rate1000 = makeBabelBox({ rate: 1000n, value: 100_000_000n, seed: 4 });

    expect(selectBestBabelBox([rate2, rate10], bn(100))?.boxId).toBe(rate10.boxId);
    expect(selectBestBabelBox([rate900, rate1000], bn(100))?.boxId).toBe(rate1000.boxId);
  });

  it("compares 64-bit rates accurately above Number.MAX_SAFE_INTEGER", () => {
    const lower = 9_007_199_254_740_992n;
    const higher = 9_007_199_254_740_993n;
    const lowerBox = makeBabelBox({ rate: lower, value: lower + SAFE_MIN_BOX_VALUE, seed: 1 });
    const higherBox = makeBabelBox({ rate: higher, value: higher + SAFE_MIN_BOX_VALUE, seed: 2 });

    expect(selectBestBabelBox([lowerBox, higherBox], bn(1))?.boxId).toBe(higherBox.boxId);
  });

  it("requires remaining balance of at least SAFE_MIN_BOX_VALUE so swaps build cleanly", () => {
    const amount = bn(100);
    const exactShortfall = makeBabelBox({
      rate: 20_000n,
      value: 2_000_000n + SAFE_MIN_BOX_VALUE - 1n,
      seed: 1
    });
    const exactMinimum = makeBabelBox({
      rate: 15_000n,
      value: 1_500_000n + SAFE_MIN_BOX_VALUE,
      seed: 2
    });

    const selected = selectBestBabelBox([exactShortfall, exactMinimum], amount);

    expect(selected?.boxId).toBe(exactMinimum.boxId);
    expect(() =>
      BabelSwapPlugin(selected!, { tokenId: TOKEN_A, amount: amount.toString() })
    ).not.toThrow();
  });

  it("skips boxes with zero or negative rates and non-positive amounts", () => {
    const zeroRate = makeBabelBox({ rate: 0n, value: 10_000_000n, seed: 1 });
    const negativeRate = makeBabelBox({ rate: -500n, value: 10_000_000n, seed: 2 });
    const validBox = makeBabelBox({ rate: 1000n, value: 10_000_000n, seed: 3 });

    expect(selectBestBabelBox([], bn(10))).toBeUndefined();
    expect(selectBestBabelBox([zeroRate, negativeRate], bn(10))).toBeUndefined();
    expect(selectBestBabelBox([zeroRate, negativeRate, validBox], bn(10))?.boxId).toBe(
      validBox.boxId
    );
    expect(selectBestBabelBox([validBox], bn(0))).toBeUndefined();
    expect(selectBestBabelBox([validBox], bn(-1))).toBeUndefined();
  });
});

describe("Babel fee liquidity helpers", () => {
  it("checks exact liquidity boundaries against SAFE_MIN_BOX_VALUE", () => {
    const box = makeBabelBox({ rate: 1000n, value: 1_100_000n + SAFE_MIN_BOX_VALUE, seed: 1 });

    expect(hasSufficientLiquidity(box, bn(1100))).toBe(true);
    expect(hasSufficientLiquidity(box, bn(1101))).toBe(false);
    expect(canCoverNanoErgs(box, bn(1_100_000))).toBe(true);
    expect(canCoverNanoErgs(box, bn(1_100_001))).toBe(false);
  });

  it("rejects boxes when a single token swap exceeds available ERG", () => {
    const box = makeBabelBox({ rate: 5_000_000n, value: 3_000_000n, seed: 1 });

    expect(canCoverNanoErgs(box, bn(1_100_000))).toBe(false);
  });

  it("rejects zero and negative rates in canCoverNanoErgs", () => {
    const zeroRate = makeBabelBox({ rate: 0n, value: 10_000_000n, seed: 1 });
    const negativeRate = makeBabelBox({ rate: -100n, value: 10_000_000n, seed: 2 });

    expect(canCoverNanoErgs(zeroRate, bn(1_100_000))).toBe(false);
    expect(canCoverNanoErgs(negativeRate, bn(1_100_000))).toBe(false);
  });
});
