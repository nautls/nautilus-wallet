import type { Amount, Box, EIP12UnsignedTransaction } from "@fleet-sdk/common";
import { ErgoAddress, RECOMMENDED_MIN_FEE_VALUE, TransactionBuilder } from "@fleet-sdk/core";
import { describe, expect, it } from "vitest";
import { computeBoxId } from "../boxId";
import {
  ERGODEX_N2T_POOL_TREE,
  ErgoDexSwapPlugin,
  parseN2TPool,
  quoteSwap,
  type ErgoDexPool,
  type SwapDirection
} from "./ergoDex";
import poolBox from "./fixtures/ergoDexSigUsdPool.json";

const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const ERG = 1_000_000_000n;
const HEIGHT = 1_700_000;

const ADDRESS = ErgoAddress.fromPublicKey(
  "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
);

function walletBox(value: bigint, assets: { tokenId: string; amount: string }[] = []) {
  const content = {
    boxId: "",
    transactionId: "1".repeat(64),
    index: 0,
    value: value.toString(),
    ergoTree: ADDRESS.ergoTree,
    creationHeight: 900,
    assets,
    additionalRegisters: {}
  };
  return { ...content, boxId: computeBoxId(content) };
}

function pool(box: Box<Amount> = poolBox): ErgoDexPool {
  const parsed = parseN2TPool(box);
  if (!parsed) throw new Error("not a pool");
  return parsed;
}

function withReserves(nanoErgs: bigint, tokens: bigint): Box<Amount> {
  const [nft, lp, y] = poolBox.assets;
  return { ...poolBox, value: nanoErgs.toString(), assets: [nft, lp, { ...y, amount: tokens }] };
}

/** `validSwap` and the successor rules of the v1 n2t Pool.sc, for a swap (LP unchanged). */
function poolAccepts(tx: EIP12UnsignedTransaction, input: Box<Amount>): boolean {
  const successor = tx.outputs[0];
  const [nft0, lp0, y0] = input.assets;
  if (successor.ergoTree !== input.ergoTree) return false;
  if (successor.additionalRegisters.R4 !== input.additionalRegisters.R4) return false;
  if (successor.assets.length !== 3) return false;
  const [nft1, lp1, y1] = successor.assets;
  if (nft1.tokenId !== nft0.tokenId || BigInt(nft1.amount) !== BigInt(nft0.amount)) return false;
  if (lp1.tokenId !== lp0.tokenId || BigInt(lp1.amount) !== BigInt(lp0.amount)) return false;
  if (y1.tokenId !== y0.tokenId) return false;
  if (BigInt(successor.value) <= 10_000_000n) return false;

  const f = BigInt(pool(input).feeNum);
  const x0 = BigInt(input.value);
  const y0n = BigInt(y0.amount);
  const dx = BigInt(successor.value) - x0;
  const dy = BigInt(y1.amount) - y0n;
  return dx > 0n
    ? y0n * dx * f >= -dy * (x0 * 1000n + dx * f)
    : x0 * dy * f >= -dx * (y0n * 1000n + dy * f);
}

function swapTx(direction: SwapDirection, amountIn: bigint, p = pool()) {
  const amountOut = quoteSwap(p, direction, amountIn);
  if (amountOut === undefined) throw new Error("no quote");

  const funds =
    direction === "ergToToken"
      ? walletBox(amountIn + ERG)
      : walletBox(ERG, [{ tokenId: SIGUSD, amount: amountIn.toString() }]);

  const tx = new TransactionBuilder(HEIGHT)
    .from([funds])
    .extend(ErgoDexSwapPlugin(p, { direction, amountIn, amountOut, recipient: ADDRESS.ergoTree }))
    .payFee(RECOMMENDED_MIN_FEE_VALUE)
    .sendChangeTo(ADDRESS)
    .build()
    .toEIP12Object();

  return { tx, amountOut };
}

describe("parseN2TPool", () => {
  it("reads a mainnet ERG/SigUSD pool", () => {
    expect(pool()).toMatchObject({
      tokenId: SIGUSD,
      nanoErgs: 156_512_955_022_142n,
      tokenAmount: 2_498_785n,
      feeNum: 995n
    });
  });

  it("rejects boxes that aren't pools", () => {
    expect(parseN2TPool({ ...poolBox, ergoTree: ADDRESS.ergoTree })).toBeUndefined();
    expect(parseN2TPool({ ...poolBox, additionalRegisters: {} })).toBeUndefined();
    expect(parseN2TPool({ ...poolBox, assets: poolBox.assets.slice(0, 2) })).toBeUndefined();
    // the same template with a different storage rent constant
    const tree = ERGODEX_N2T_POOL_TREE.replace("0580dac409", "0500");
    expect(parseN2TPool({ ...poolBox, ergoTree: tree })).toBeUndefined();
  });
});

describe("quoteSwap", () => {
  it.each<[SwapDirection, bigint]>([
    ["ergToToken", 1n * ERG],
    ["ergToToken", 12_345n * ERG + 6789n],
    ["tokenToErg", 1n],
    ["tokenToErg", 10_000n]
  ])("gives the most the pool accepts, %s %d", (direction, amountIn) => {
    const { tx, amountOut } = swapTx(direction, amountIn);
    expect(poolAccepts(tx, poolBox)).toBe(true);

    // one more unit out breaks the pool's bound
    const greedy = structuredClone(tx);
    const successor = greedy.outputs[0];
    if (direction === "ergToToken") {
      successor.assets[2].amount = (BigInt(successor.assets[2].amount) - 1n).toString();
    } else {
      successor.value = (BigInt(successor.value) - 1n).toString();
    }
    expect(poolAccepts(greedy, poolBox)).toBe(false);
    expect(amountOut).toBeGreaterThan(0n);
  });

  it("charges the pool's fee", () => {
    const p = pool(withReserves(1000n * ERG, 1000n * ERG));
    // 0.5% fee on a trade too small to move the price
    expect(quoteSwap(p, "ergToToken", 1_000_000n)).toBe(994_999n);
  });

  it("refuses trades the pool can't make", () => {
    const p = pool();
    expect(quoteSwap(p, "ergToToken", 0n)).toBeUndefined();
    // too little ERG to buy one cent
    expect(quoteSwap(p, "ergToToken", 1000n)).toBeUndefined();

    const shallow = pool(withReserves(20_000_000n, 100n));
    // would leave the pool at or below its storage rent
    expect(quoteSwap(shallow, "tokenToErg", 1_000_000n)).toBeUndefined();
  });
});

describe("ErgoDexSwapPlugin", () => {
  it("spends the pool with its successor first and pays the buyer", () => {
    const { tx, amountOut } = swapTx("ergToToken", 100n * ERG);

    expect(tx.inputs.map((i) => i.boxId)).toContain(poolBox.boxId);
    expect(tx.outputs[0].ergoTree).toBe(poolBox.ergoTree);
    expect(tx.outputs[0].value).toBe((156_512_955_022_142n + 100n * ERG).toString());
    expect(tx.outputs[1]).toMatchObject({
      ergoTree: ADDRESS.ergoTree,
      assets: [{ tokenId: SIGUSD, amount: amountOut.toString() }]
    });
  });

  it("pays ERG out of the pool", () => {
    const { tx, amountOut } = swapTx("tokenToErg", 1000n);

    expect(tx.outputs[0].value).toBe((156_512_955_022_142n - amountOut).toString());
    expect(tx.outputs[0].assets[2]).toEqual({ tokenId: SIGUSD, amount: "2499785" });
    expect(tx.outputs[1]).toMatchObject({
      ergoTree: ADDRESS.ergoTree,
      value: amountOut.toString()
    });
    expect(poolAccepts(tx, poolBox)).toBe(true);
  });
});
