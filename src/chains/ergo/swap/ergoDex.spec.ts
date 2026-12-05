import type { Amount, Box, EIP12UnsignedTransaction } from "@fleet-sdk/common";
import {
  ErgoAddress,
  RECOMMENDED_MIN_FEE_VALUE,
  SAFE_MIN_BOX_VALUE,
  TransactionBuilder
} from "@fleet-sdk/core";
import { MockChain } from "@fleet-sdk/mock-chain";
import { describe, expect, it } from "vitest";
import {
  ERGODEX_N2T_POOL_TREE,
  ErgoDexSwapPlugin,
  ergoDexVenue,
  parseN2TPool,
  quoteSwap,
  quoteSwapInput,
  swapFailure,
  type ErgoDexPool,
  type SwapDirection
} from "./ergoDex";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import poolBox from "./fixtures/ergoDexSigUsdPool.json";

const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const ERG = 1_000_000_000n;
const POOL_NANOERGS = 156_512_955_022_142n;
const POOL_SIGUSD = 2_498_785n;

const OTHER = ErgoAddress.fromPublicKey(
  "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"
);

function parsed(box: Box<Amount> = poolBox): ErgoDexPool {
  const pool = parseN2TPool(box);
  if (!pool) throw new Error("not a pool");
  return pool;
}

function withReserves(nanoErgs: bigint, tokens: bigint): Box<Amount> {
  const [nft, lp, y] = poolBox.assets;
  return { ...poolBox, value: nanoErgs.toString(), assets: [nft, lp, { ...y, amount: tokens }] };
}

/** A chain holding the mainnet pool and a user funded for the trade, run by the real contract. */
function setup(direction: SwapDirection, amountIn: bigint) {
  const chain = new MockChain({ height: poolBox.creationHeight + 1000 });
  const pool = chain.addParty(ERGODEX_N2T_POOL_TREE, "pool");
  pool.addUTxOs(poolBox);

  const user = chain.newParty("user");
  user.addBalance(
    direction === "ergToToken"
      ? { nanoergs: amountIn + ERG }
      : { nanoergs: ERG, tokens: [{ tokenId: SIGUSD, amount: amountIn }] }
  );

  const amountOut = quoteSwap(parsed(), direction, amountIn);
  if (amountOut === undefined) throw new Error("no quote");

  const tx = new TransactionBuilder(chain.height)
    .from(user.utxos.toArray())
    .extend(
      ErgoDexSwapPlugin(parsed(), { direction, amountIn, amountOut, recipient: user.ergoTree })
    )
    .payFee(RECOMMENDED_MIN_FEE_VALUE)
    .sendChangeTo(user.address)
    .build()
    .toEIP12Object();

  return { chain, pool, user, tx, amountOut };
}

/** Moves one more unit of the bought asset from the pool's successor to the buyer. */
function greedy(tx: EIP12UnsignedTransaction, direction: SwapDirection) {
  const copy = structuredClone(tx);
  const [successor, bought] = copy.outputs;
  if (direction === "ergToToken") {
    successor.assets[2].amount = (BigInt(successor.assets[2].amount) - 1n).toString();
    bought.assets[0].amount = (BigInt(bought.assets[0].amount) + 1n).toString();
  } else {
    successor.value = (BigInt(successor.value) - 1n).toString();
    bought.value = (BigInt(bought.value) + 1n).toString();
  }
  return copy;
}

describe("parseN2TPool", () => {
  it("reads a mainnet ERG/SigUSD pool", () => {
    expect(parsed()).toMatchObject({
      tokenId: SIGUSD,
      nanoErgs: POOL_NANOERGS,
      tokenAmount: POOL_SIGUSD,
      feeNum: 995n
    });
  });

  it("rejects boxes that aren't pools", () => {
    expect(parseN2TPool({ ...poolBox, ergoTree: OTHER.ergoTree })).toBeUndefined();
    expect(parseN2TPool({ ...poolBox, additionalRegisters: {} })).toBeUndefined();
    expect(parseN2TPool({ ...poolBox, assets: poolBox.assets.slice(0, 2) })).toBeUndefined();
    // the same template with a different storage rent constant
    const tree = ERGODEX_N2T_POOL_TREE.replace("0580dac409", "0500");
    expect(parseN2TPool({ ...poolBox, ergoTree: tree })).toBeUndefined();
  });
});

describe("quoteSwap", () => {
  it("charges the pool's fee", () => {
    const pool = parsed(withReserves(1000n * ERG, 1000n * ERG));
    // 0.5% fee on a trade too small to move the price
    expect(quoteSwap(pool, "ergToToken", 1_000_000n)).toBe(994_999n);
  });

  it("refuses trades the pool can't make", () => {
    expect(quoteSwap(parsed(), "ergToToken", 0n)).toBeUndefined();
    // too little ERG to buy one cent
    expect(quoteSwap(parsed(), "ergToToken", 1000n)).toBeUndefined();

    expect(swapFailure(parsed(), "ergToToken", 1000n)).toBe("tooSmall");

    const shallow = parsed(withReserves(20_000_000n, 100n));
    // would leave the pool at or below its storage rent
    expect(quoteSwap(shallow, "tokenToErg", 1_000_000n)).toBeUndefined();
    expect(swapFailure(shallow, "tokenToErg", 1_000_000n)).toBe("tooLarge");
  });

  it("sells for less ERG than a box can hold", () => {
    // a token worth a millionth of an ERG
    const cheap = parsed(withReserves(1_000n * ERG, 1_000_000_000n));
    expect(quoteSwap(cheap, "tokenToErg", 100n)).toBeLessThan(SAFE_MIN_BOX_VALUE);
  });
});

describe("quoteSwapInput", () => {
  it.each<[SwapDirection, bigint]>([
    ["ergToToken", 1n],
    ["ergToToken", 1_234n],
    ["ergToToken", 1_000_000n],
    ["tokenToErg", 10_000_000n],
    ["tokenToErg", 5n * ERG],
    ["tokenToErg", 12_345n * ERG + 1n]
  ])("takes the least that pays enough, %s for %d", (direction, wanted) => {
    const pool = parsed();
    const amountIn = quoteSwapInput(pool, direction, wanted) as bigint;

    expect(quoteSwap(pool, direction, amountIn)).toBeGreaterThanOrEqual(wanted);
    expect(quoteSwap(pool, direction, amountIn - 1n) ?? 0n).toBeLessThan(wanted);
  });

  it("refuses outputs the pool can't pay", () => {
    expect(quoteSwapInput(parsed(), "ergToToken", POOL_SIGUSD)).toBeUndefined();
    expect(quoteSwapInput(parsed(), "ergToToken", 0n)).toBeUndefined();
    // would leave the pool at or below its storage rent
    expect(quoteSwapInput(parsed(), "tokenToErg", POOL_NANOERGS - 10_000_000n)).toBeUndefined();
  });
});

describe("ErgoDexSwapPlugin", () => {
  it.each<[SwapDirection, bigint]>([
    ["ergToToken", 1n * ERG],
    ["ergToToken", 12_345n * ERG + 6789n],
    ["tokenToErg", 1n],
    ["tokenToErg", 10_000n]
  ])("makes a swap the pool contract accepts, %s %d", (direction, amountIn) => {
    const { chain, pool, user, tx, amountOut } = setup(direction, amountIn);

    // the quote is the most the pool pays
    expect(chain.execute(greedy(tx, direction), { signers: [user], throw: false })).toBe(false);
    expect(chain.execute(tx, { signers: [user] })).toBe(true);

    const toErg = direction === "tokenToErg";
    expect(pool.balance.nanoergs).toBe(
      toErg ? POOL_NANOERGS - amountOut : POOL_NANOERGS + amountIn
    );
    expect(pool.balance.tokens.find((t) => t.tokenId === SIGUSD)?.amount).toBe(
      toErg ? POOL_SIGUSD + amountIn : POOL_SIGUSD - amountOut
    );
  });

  it("leaves the ERG bought for the seller's change", () => {
    const { tx, user, amountOut } = setup("tokenToErg", 1n);

    const own = tx.outputs.filter((o) => o.ergoTree === user.ergoTree);
    expect(own).toHaveLength(1);
    expect(BigInt(own[0].value)).toBe(ERG + amountOut - RECOMMENDED_MIN_FEE_VALUE);
  });

  it("puts the successor first and pays the buyer", () => {
    const { tx, user, amountOut } = setup("ergToToken", 100n * ERG);

    expect(tx.inputs.map((i) => i.boxId)).toContain(poolBox.boxId);
    expect(tx.outputs[0]).toMatchObject({
      ergoTree: poolBox.ergoTree,
      additionalRegisters: poolBox.additionalRegisters
    });
    expect(tx.outputs[1]).toMatchObject({
      ergoTree: user.ergoTree,
      assets: [{ tokenId: SIGUSD, amount: amountOut.toString() }]
    });
  });
});

describe("ergoDexVenue", () => {
  const venue = ergoDexVenue(parsed());
  const buy = (amountIn: bigint) => ({
    fromTokenId: ERG_TOKEN_ID,
    toTokenId: SIGUSD,
    amountIn,
    txFee: RECOMMENDED_MIN_FEE_VALUE
  });

  it("is named by its pool's NFT and trades its token against ERG", () => {
    expect(venue.id).toBe(poolBox.assets[0].tokenId);
    expect(venue.pairs).toEqual([[ERG_TOKEN_ID, SIGUSD]]);
    expect(venue.label()).toEqual({ key: "swap.ergoDex", fees: { fee: 0.005 } });
  });

  it("quotes either way, and says why it can't", () => {
    expect(venue.quote(buy(ERG))).toMatchObject({
      venue,
      amountIn: ERG,
      amountOut: quoteSwap(parsed(), "ergToToken", ERG)
    });
    expect(venue.quote({ ...buy(0n), amountIn: undefined, amountOut: 100n })).toMatchObject({
      amountIn: quoteSwapInput(parsed(), "ergToToken", 100n),
      amountOut: 100n
    });
    expect(venue.quote(buy(1_000n))).toBe("tooSmall");
    expect(venue.quote({ ...buy(0n), amountIn: undefined, amountOut: POOL_SIGUSD })).toBe(
      "tooLarge"
    );
    expect(venue.quote({ ...buy(ERG), toTokenId: "ab".repeat(32) })).toBeUndefined();
  });

  it("tells the price impact, its fee aside", () => {
    // large enough for rounding to a whole cent not to count
    const small = venue.quote(buy(100n * ERG));
    const large = venue.quote(buy(10_000n * ERG));
    if (typeof small !== "object" || typeof large !== "object") throw new Error("no quote");

    expect(venue.priceImpact?.(small)).toBeLessThan(0.002);
    // a trade the size of a fifteenth of the pool moves its price by about as much
    expect(venue.priceImpact?.(large)).toBeCloseTo(0.06, 2);
  });

  it("makes a swap that pays its own network fee", () => {
    const chain = new MockChain({ height: poolBox.creationHeight + 1000 });
    chain.addParty(ERGODEX_N2T_POOL_TREE, "pool").addUTxOs(poolBox);
    const user = chain.newParty("user");
    user.addBalance({ nanoergs: 2n * ERG });
    const quote = venue.quote(buy(ERG));
    if (typeof quote !== "object") throw new Error("no quote");

    const tx = new TransactionBuilder(chain.height)
      .from(user.utxos.toArray())
      .extend(venue.plugin(quote, { recipient: user.ergoTree, txFee: RECOMMENDED_MIN_FEE_VALUE }))
      .sendChangeTo(user.address)
      .build()
      .toEIP12Object();

    expect(chain.execute(tx, { signers: [user] })).toBe(true);
    expect(user.balance.nanoergs).toBe(ERG - RECOMMENDED_MIN_FEE_VALUE);
  });
});
