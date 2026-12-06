import type { Amount, Box, EIP12UnsignedTransaction } from "@fleet-sdk/common";
import { ErgoAddress, RECOMMENDED_MIN_FEE_VALUE, TransactionBuilder } from "@fleet-sdk/core";
import { MockChain } from "@fleet-sdk/mock-chain";
import { parse, SBigInt, SColl, SLong, SPair } from "@fleet-sdk/serializer";
import { describe, expect, it } from "vitest";
import {
  LITHOS_MIN_RENT,
  lithosVenue,
  parseLithosSwapPool,
  quoteLithosSwap,
  quoteLithosSwapInput,
  type LithosPool
} from "./lithos";
import type { SwapDirection } from "./poolVenue";
import type { SwapRequest } from "./venue";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import cypxBox from "./fixtures/lithosCypxPool.json";
import litBox from "./fixtures/lithosLitPool.json";

const ERG = 1_000_000_000n;
const LIT = litBox.assets[1].tokenId;
const CYPX = cypxBox.assets[1].tokenId;

const OTHER = ErgoAddress.fromPublicKey(
  "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
);

/**
 * Mainnet runs ErgoTree v3 from block version 4; the mock chain defaults to 3. It replaces its
 * parameters whole rather than merging them, so every one must be given, not only the version.
 */
const V6_PARAMETERS = {
  storageFeeFactor: 1_250_000,
  minValuePerByte: 360,
  maxBlockSize: 1_271_009,
  tokenAccessCost: 100,
  inputCost: 2407,
  dataInputCost: 100,
  outputCost: 197,
  maxBlockCost: 8_001_091,
  blockVersion: 4
};

function parsed(box: Box<Amount> = litBox): LithosPool {
  const pool = parseLithosSwapPool(box);
  if (!pool) throw new Error("not a pool");
  return pool;
}

function withRegister(key: "R4" | "R5" | "R6" | "R7" | "R8", value: string): Box<Amount> {
  return { ...litBox, additionalRegisters: { ...litBox.additionalRegisters, [key]: value } };
}

function request(tokenId: string, direction: SwapDirection, amountIn: bigint): SwapRequest {
  const buying = direction === "ergToToken";
  return {
    fromTokenId: buying ? ERG_TOKEN_ID : tokenId,
    toTokenId: buying ? tokenId : ERG_TOKEN_ID,
    amountIn,
    txFee: RECOMMENDED_MIN_FEE_VALUE
  };
}

/** Swaps through the venue on a chain holding the mainnet pool, run by the real contract. */
function swap(box: Box<Amount>, direction: SwapDirection, amountIn: bigint, amountOut?: bigint) {
  const chain = new MockChain({ height: box.creationHeight + 100, parameters: V6_PARAMETERS });
  chain.addParty(box.ergoTree, "pool").addUTxOs(box);

  const tokenId = box.assets[1].tokenId;
  const user = chain.newParty("user");
  user.addBalance(
    direction === "ergToToken"
      ? { nanoergs: amountIn + ERG }
      : { nanoergs: ERG, tokens: [{ tokenId, amount: amountIn }] }
  );

  const venue = lithosVenue(parsed(box));
  const quote = venue.quote(
    amountOut === undefined
      ? request(tokenId, direction, amountIn)
      : { ...request(tokenId, direction, 0n), amountIn: undefined, amountOut }
  );
  if (typeof quote !== "object") throw new Error(`no quote: ${quote}`);

  const tx = new TransactionBuilder(chain.height)
    .from(user.utxos.toArray())
    .extend(venue.plugin(quote, { recipient: user.ergoTree, txFee: quote.txFee }))
    .sendChangeTo(user.address)
    .build()
    .toEIP12Object();

  return { chain, user, tx, quote };
}

/** Moves one more unit of the bought asset from the pool's successor to the swapper. */
function greedy(tx: EIP12UnsignedTransaction, direction: SwapDirection) {
  const copy = structuredClone(tx);
  const [successor, bought] = copy.outputs;
  if (direction === "ergToToken") {
    successor.assets[1].amount = (BigInt(successor.assets[1].amount) - 1n).toString();
    bought.assets[0].amount = (BigInt(bought.assets[0].amount) + 1n).toString();
  } else {
    const change = copy.outputs[copy.outputs.length - 2];
    successor.value = (BigInt(successor.value) - 1n).toString();
    change.value = (BigInt(change.value) + 1n).toString();
  }
  return copy;
}

describe("parseLithosSwapPool", () => {
  it("reads a mainnet ERG/LIT pool", () => {
    expect(parsed()).toMatchObject({
      tokenId: LIT,
      nanoErgs: 2_507_989_209_576n,
      tokenAmount: 388_103_832_287_706n,
      pending: [0n, 0n],
      feeNum: 9985n,
      ergFee: 15n,
      tokenFee: 15n,
      supply: 0x7fffffffffffffffn - 9_223_275_085_730_679_004n
    });
  });

  it("leaves pending fees out of the reserves", () => {
    expect(parsed(cypxBox)).toMatchObject({
      tokenId: CYPX,
      nanoErgs: 1_159_478_536_914n - 977_287_214n,
      tokenAmount: 46_014_921_911n - 18_491_042n,
      pending: [977_287_214n, 18_491_042n]
    });
  });

  it("rejects boxes the swap path can't spend", () => {
    expect(parseLithosSwapPool({ ...litBox, ergoTree: OTHER.ergoTree })).toBeUndefined();
    expect(parseLithosSwapPool({ ...litBox, value: LITHOS_MIN_RENT.toString() })).toBeUndefined();
    expect(parseLithosSwapPool({ ...litBox, assets: litBox.assets.slice(0, 2) })).toBeUndefined();
    // no fee-per-share accumulator to advance
    expect(parseLithosSwapPool(withRegister("R7", SLong(0n).toHex()))).toBeUndefined();
    // a providers' fee that leaves the curve nothing
    expect(
      parseLithosSwapPool(withRegister("R5", SColl(SLong, [9985n, 10_000n, 15n]).toHex()))
    ).toBeUndefined();
    expect(
      parseLithosSwapPool(withRegister("R5", SColl(SLong, [0n, 15n, 15n]).toHex()))
    ).toBeUndefined();
    // pending fees the contract can't read as a Coll[Long]
    expect(
      parseLithosSwapPool(withRegister("R6", SPair(SLong(0n), SLong(0n)).toHex()))
    ).toBeUndefined();
    expect(
      parseLithosSwapPool(withRegister("R6", SColl(SBigInt, [0n, 0n]).toHex()))
    ).toBeUndefined();
    // no supply: the contract would divide by zero
    expect(
      parseLithosSwapPool(withRegister("R4", SLong(0x7fffffffffffffffn).toHex()))
    ).toBeUndefined();
  });
});

describe("quoteLithosSwap", () => {
  it("sets the providers' fee aside before the curve takes its own", () => {
    const pool = parsed();
    const net = 10n * ERG - (10n * ERG * 15n) / 10_000n;
    const expected = (pool.tokenAmount * net * 9985n) / (pool.nanoErgs * 10_000n + net * 9985n);
    expect(quoteLithosSwap(pool, "ergToToken", 10n * ERG)).toBe(expected);
  });

  it("says why it can't trade", () => {
    expect(quoteLithosSwap(parsed(), "ergToToken", 0n)).toBe("tooSmall");
    expect(quoteLithosSwap(parsed(), "tokenToErg", 1n)).toBe("tooSmall");
    // all the LIT there is would still not take the pool's ERG, but leave it under its rent
    const shallow = parsed({ ...litBox, value: (LITHOS_MIN_RENT + ERG).toString() });
    expect(quoteLithosSwap(shallow, "tokenToErg", shallow.tokenAmount * 1000n)).toBe("tooLarge");
  });
});

describe("quoteLithosSwapInput", () => {
  it.each<[LithosPool, SwapDirection, bigint[]]>([
    [parsed(), "ergToToken", [1n, 7n, 155n, 10n ** 6n, 10n ** 9n, 10n ** 12n, 10n ** 14n]],
    [parsed(), "tokenToErg", [1n, 999n, 10n ** 6n, 10n ** 9n, 10n ** 12n]],
    [parsed(cypxBox), "ergToToken", [1n, 3n, 10n ** 4n, 10n ** 9n]],
    [parsed(cypxBox), "tokenToErg", [1n, 10n ** 6n, 10n ** 9n, 10n ** 11n]]
  ])("takes the least that pays at least the amount out", (pool, direction, targets) => {
    for (const target of targets) {
      const amountIn = quoteLithosSwapInput(pool, direction, target);
      if (amountIn === undefined) throw new Error(`no input for ${target}`);

      const out = quoteLithosSwap(pool, direction, amountIn);
      expect(typeof out === "bigint" && out >= target).toBe(true);
      const less = quoteLithosSwap(pool, direction, amountIn - 1n);
      expect(typeof less !== "bigint" || less < target).toBe(true);
    }
  });

  it("refuses outputs the pool can't pay", () => {
    expect(quoteLithosSwapInput(parsed(), "ergToToken", 0n)).toBeUndefined();
    expect(quoteLithosSwapInput(parsed(), "ergToToken", parsed().tokenAmount)).toBeUndefined();
    expect(quoteLithosSwapInput(parsed(), "tokenToErg", parsed().nanoErgs)).toBeUndefined();
  });
});

describe("lithosVenue", () => {
  const venue = lithosVenue(parsed());

  it("is named by its pool's NFT and trades its token against ERG", () => {
    expect(venue.id).toBe(litBox.assets[0].tokenId);
    expect(venue.kind).toBe("lithos");
    expect(venue.pairs).toEqual([[ERG_TOKEN_ID, LIT]]);
    expect(venue.quote(request(CYPX, "ergToToken", ERG))).toBeUndefined();
  });

  it.each<SwapDirection>(["ergToToken", "tokenToErg"])(
    "counts both of the pool's fees as one, worth in ERG what they cost (%s)",
    (direction) => {
      const amountIn = direction === "ergToToken" ? 100n * ERG : 10n ** 12n;
      const quote = venue.quote(request(LIT, direction, amountIn));
      if (typeof quote !== "object") throw new Error("no quote");

      const [poolFee] = venue.fees(quote);
      expect(poolFee.kind).toBe("pool");
      // 0.15% to the providers, and 0.15% of the rest left in the pool
      expect(poolFee.share).toBeCloseTo(0.00299775, 9);
      const ergSide = direction === "ergToToken" ? amountIn : quote.amountOut;
      expect(Number(poolFee.nanoErgs) / Number(ergSide)).toBeCloseTo(0.003, 4);
    }
  );

  it("tells the price impact, its fees aside", () => {
    const impact = (amountIn: bigint) => {
      const quote = venue.quote(request(LIT, "ergToToken", amountIn));
      if (typeof quote !== "object") throw new Error("no quote");
      return venue.priceImpact?.(quote) ?? NaN;
    };
    expect(impact(ERG)).toBeLessThan(0.001);
    // a trade a tenth the size of the pool moves its price by about as much
    expect(impact(250n * ERG)).toBeCloseTo(0.09, 2);
  });
});

describe("swaps through the pool contract", () => {
  it.each<[string, Box<Amount>, SwapDirection, bigint]>([
    ["LIT", litBox, "ergToToken", 10n * ERG],
    ["LIT", litBox, "tokenToErg", 50_000_000_000n],
    ["CYPX", cypxBox, "ergToToken", 3n * ERG],
    ["CYPX", cypxBox, "tokenToErg", 100_000_000n],
    // too small for a service fee
    ["LIT", litBox, "ergToToken", 2n * RECOMMENDED_MIN_FEE_VALUE]
  ])("are accepted, and only as quoted (%s, %s)", (_, box, direction, amountIn) => {
    const { chain, user, tx } = swap(box, direction, amountIn);

    expect(tx.inputs[0].boxId).toBe(box.boxId);
    expect(tx.inputs[0].extension).toEqual({ 0: "0200" });
    expect(chain.execute(greedy(tx, direction), { signers: [user], throw: false })).toBe(false);
    expect(chain.execute(tx, { signers: [user], throw: false })).toBe(true);
  });

  it.each<[SwapDirection, bigint, bigint]>([
    ["ergToToken", 100n * ERG, 1_000_000_000_000n],
    ["tokenToErg", 10n ** 13n, 5n * ERG]
  ])("pay at least the amount asked for (%s)", (direction, funds, amountOut) => {
    const { chain, user, tx, quote } = swap(litBox, direction, funds, amountOut);

    expect(quote.amountOut).toBeGreaterThanOrEqual(amountOut);
    expect(chain.execute(tx, { signers: [user], throw: false })).toBe(true);
  });

  it("adds the providers' fee to what the pool owes its vault", () => {
    const pool = parsed(cypxBox);
    const { tx } = swap(cypxBox, "tokenToErg", 10n ** 9n);
    const pending = parse<bigint[]>(tx.outputs[0].additionalRegisters.R6 as string);
    expect(pending).toEqual([pool.pending[0], pool.pending[1] + (10n ** 9n * 50n) / 10_000n]);
  });
});
