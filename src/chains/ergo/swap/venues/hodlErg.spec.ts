import type { Amount, Box } from "@fleet-sdk/common";
import { RECOMMENDED_MIN_FEE_VALUE, SAFE_MIN_BOX_VALUE, TransactionBuilder } from "@fleet-sdk/core";
import { blake2b256, hex } from "@fleet-sdk/crypto";
import { MockChain } from "@fleet-sdk/mock-chain";
import { SInt, SLong } from "@fleet-sdk/serializer";
import { describe, expect, it } from "vitest";
import { hodlErgVenue } from "./hodlErg";
import type { SwapRequest } from "../venue";
import {
  burnOf,
  HODLERG_BANK_TREE,
  HODLERG_TOKEN_ID,
  MIN_PHOENIX_FEE,
  mintableFor,
  mintCost,
  parseHodlErgBank,
  PHOENIX_FEE_TREE,
  type HodlErgBank
} from "@/chains/ergo/dex/hodlErg";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import beforeBurn from "./fixtures/hodlErgBankBeforeBurn.json";
import beforeMint from "./fixtures/hodlErgBankBeforeMint.json";

const ERG = 1_000_000_000n;
const HODLERG = 1_000_000_000n;
const TX_FEE = RECOMMENDED_MIN_FEE_VALUE;

function parsed(box: Box<Amount> = beforeBurn): HodlErgBank {
  const bank = parseHodlErgBank(box);
  if (!bank) throw new Error("not the bank");
  return bank;
}

function request(buying: boolean, amount: bigint, side: "in" | "out" = "in"): SwapRequest {
  const pair = buying
    ? { fromTokenId: ERG_TOKEN_ID, toTokenId: HODLERG_TOKEN_ID }
    : { fromTokenId: HODLERG_TOKEN_ID, toTokenId: ERG_TOKEN_ID };
  return side === "in"
    ? { ...pair, txFee: TX_FEE, amountIn: amount }
    : { ...pair, txFee: TX_FEE, amountOut: amount };
}

/** Swaps through the venue on a chain holding the mainnet bank, run by the real contract. */
function swap(box: Box<Amount>, buying: boolean, amountIn: bigint) {
  const chain = new MockChain({ height: box.creationHeight + 100 });
  chain.addParty(box.ergoTree, "bank").addUTxOs(box);
  const creators = chain.addParty(PHOENIX_FEE_TREE, "creators");

  const user = chain.newParty("user");
  user.addBalance(
    buying
      ? { nanoergs: amountIn + ERG }
      : { nanoergs: SAFE_MIN_BOX_VALUE, tokens: [{ tokenId: HODLERG_TOKEN_ID, amount: amountIn }] }
  );

  const venue = hodlErgVenue(parsed(box));
  const quote = venue.quote(request(buying, amountIn));
  if (typeof quote !== "object") throw new Error(`no quote: ${quote}`);

  const tx = new TransactionBuilder(chain.height)
    .from(user.utxos.toArray())
    .extend(venue.plugin(quote, { recipient: user.ergoTree, txFee: quote.txFee }))
    .sendChangeTo(user.address)
    .build()
    .toEIP12Object();

  return { chain, user, creators, tx, quote, venue };
}

describe("parseHodlErgBank", () => {
  it("reads the mainnet bank", () => {
    expect(parsed()).toMatchObject({
      nanoErgs: 57_090_668_264_564n,
      reserve: 97_686_136_223_735_702n,
      supply: 97_739_924_000_000_000n,
      precision: 1_000_000n,
      minValue: 1_000_000n,
      bankFeeNum: 30n,
      devFeeNum: 3n
    });
  });

  it("reads no other box", () => {
    const [nft, coin] = beforeBurn.assets;
    const other = { ...nft, tokenId: "a".repeat(64) };
    expect(parseHodlErgBank({ ...beforeBurn, ergoTree: HODLERG_BANK_TREE + "00" })).toBeUndefined();
    expect(parseHodlErgBank({ ...beforeBurn, assets: [other, coin] })).toBeUndefined();
    expect(
      parseHodlErgBank({
        ...beforeBurn,
        additionalRegisters: { ...beforeBurn.additionalRegisters, R7: SInt(3).toHex() }
      })
    ).toBeUndefined();
  });

  it("pays the creators' fee to the tree the bank checks", () => {
    const hash = hex.encode(blake2b256(hex.decode(PHOENIX_FEE_TREE)));
    expect(HODLERG_BANK_TREE).toContain(`0e20${hash}`);
  });
});

describe("bank math", () => {
  it("burns as a mainnet burn of 1000 hodlERG did", () => {
    const bank = parsed(beforeBurn);
    const { released, bankFee, devFee, proceeds } = burnOf(bank, 1000n * HODLERG);
    expect(bank.nanoErgs - released + bankFee).toBe(56_061_105_414_564n);
    expect(devFee).toBe(3_184_215_000n);
    // that seller paid the miner fee out of the proceeds
    expect(proceeds - 1_500_000n).toBe(1_026_377_135_000n);
  });

  it("mints the most coins a payment's worth", () => {
    const bank = parsed(beforeMint);
    // a mainnet mint of 1 ERG took 942,200,698: the contract allows one more
    const coins = mintableFor(bank, ERG);
    expect(coins).toBe(942_200_699n);
    expect(mintCost(bank, coins)).toBeLessThanOrEqual(ERG);
    expect(mintCost(bank, coins + 1n)).toBeGreaterThan(ERG);
  });
});

describe("hodlErgVenue", () => {
  it("mints through the bank contract", () => {
    const { chain, user, tx, quote } = swap(beforeMint, true, 10n * ERG);

    expect(chain.execute(tx, { signers: [user] })).toBe(true);
    expect(user.balance.tokens).toEqual([{ tokenId: HODLERG_TOKEN_ID, amount: quote.amountOut }]);
    // the bought coins' box went to the swapper too
    expect(user.balance.nanoergs).toBe(ERG);
  });

  it("burns through the bank contract, the creator fee third", () => {
    const { chain, user, creators, tx, quote } = swap(beforeBurn, false, 100n * HODLERG);

    expect(tx.outputs[2].ergoTree).toBe(PHOENIX_FEE_TREE);
    expect(chain.execute(tx, { signers: [user] })).toBe(true);
    expect(user.balance.tokens).toEqual([]);
    expect(user.balance.nanoergs).toBe(SAFE_MIN_BOX_VALUE + quote.amountOut);
    expect(creators.balance.nanoergs).toBe(burnOf(parsed(beforeBurn), 100n * HODLERG).devFee);
  });

  it("is rejected by the contract when it takes a nanoERG more", () => {
    const { chain, user, tx } = swap(beforeBurn, false, 100n * HODLERG);
    const greedy = structuredClone(tx);
    const [successor, received] = greedy.outputs;
    successor.value = (BigInt(successor.value) - 1n).toString();
    received.value = (BigInt(received.value) + 1n).toString();

    expect(chain.execute(greedy, { signers: [user], throw: false })).toBe(false);
  });

  it("charges no bank fee on mints, only the service fee", () => {
    const venue = hodlErgVenue(parsed());
    const quote = venue.quote(request(true, 10n * ERG));
    if (typeof quote !== "object") throw new Error("no quote");

    const fees = venue.fees(quote);
    expect(fees).toEqual([
      { kind: "service", share: 0.0022, nanoErgs: ((10n * ERG - TX_FEE) * 22n) / 10_000n }
    ]);
    expect(venue.priceImpact).toBeUndefined();
  });

  it("tells the protocol, creator and service fees of a burn", () => {
    const bank = parsed();
    const venue = hodlErgVenue(bank);
    const quote = venue.quote(request(false, 100n * HODLERG));
    if (typeof quote !== "object") throw new Error("no quote");

    const { bankFee, devFee, proceeds } = burnOf(bank, 100n * HODLERG);
    expect(venue.fees(quote)).toEqual([
      { kind: "protocol", share: 0.03, nanoErgs: bankFee },
      { kind: "creator", share: 0.003, nanoErgs: devFee },
      { kind: "service", share: 0.0022, nanoErgs: (proceeds * 22n) / 10_000n }
    ]);
    expect(quote.amountOut).toBe(proceeds - (proceeds * 22n) / 10_000n - TX_FEE);
  });

  it("won't burn so little the creators' fee can't fill a box", () => {
    const bank = parsed();
    const venue = hodlErgVenue(bank);
    let coins = 1n;
    while (burnOf(bank, coins).devFee < MIN_PHOENIX_FEE) coins *= 2n;

    expect(venue.quote(request(false, coins / 4n))).toBe("tooSmall");
    expect(typeof venue.quote(request(false, coins * 16n))).toBe("object");
  });

  it("won't mint the bank's last coin", () => {
    expect(hodlErgVenue(parsed()).quote(request(true, 10n ** 18n))).toBe("tooLarge");
  });

  it("won't take the bank below its minimum value", () => {
    const minValue = BigInt(beforeBurn.value) / 2n;
    const box = {
      ...beforeBurn,
      additionalRegisters: { ...beforeBurn.additionalRegisters, R6: SLong(minValue).toHex() }
    };
    const bank = parsed(box);
    const venue = hodlErgVenue(bank);
    const circulating = bank.supply - bank.reserve;

    expect(venue.quote(request(false, (circulating * 6n) / 10n))).toBe("tooLarge");
    expect(typeof venue.quote(request(false, (circulating * 4n) / 10n))).toBe("object");
  });

  it.each([
    ["buying", true],
    ["selling", false]
  ])("quotes the least to pay for a wanted amount when %s", (_, buying) => {
    const venue = hodlErgVenue(parsed());
    const wanted = [
      1n,
      7n,
      999_999n,
      ERG / 3n,
      ERG / 2n,
      454_545_455n,
      12_345_678_901n,
      1000n * ERG + 1n
    ];
    for (const amount of wanted) {
      const quote = venue.quote(request(buying, amount, "out"));
      if (typeof quote !== "object") {
        // only a burn can be too small for its fee boxes
        expect(buying).toBe(false);
        continue;
      }
      expect(quote.amountOut).toBeGreaterThanOrEqual(amount);

      const less = venue.quote(request(buying, quote.amountIn - 1n));
      if (typeof less === "object") expect(less.amountOut).toBeLessThan(amount);
    }
  });
});
