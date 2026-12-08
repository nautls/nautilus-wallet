import type { Amount, Box } from "@fleet-sdk/common";
import { MockChain, type KeyedMockChainParty } from "@fleet-sdk/mock-chain";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ERGODEX_N2T_POOL_TREE } from "@/chains/ergo/dex/ergoDex";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { createBank } from "@/chains/ergo/sigmaUsd/quotes";
import snapshot from "../../../../tests/e2e/fixtures/data/sigmausd.json";
import { parseErgoDexPool, type ErgoDexPool } from "@/chains/ergo/dex/ergoDex";
import { ergoDexVenue, quoteSwap } from "./venues/ergoDex";
import poolBox from "./venues/fixtures/ergoDexSigUsdPool.json";
import { bestRoute } from "./router";
import { sigmaUsdVenue } from "./venues/sigmaUsd";
import { createSwapTransaction, PriceChangedError } from "./transactionFactory";

const SIGUSD = "03faf2cb329f2e90d6d23b58d91bbb6c046aa143261cc21f52fbe2824bfcbf04";
const SIGRSV = "003bd19d0187117f130b62e1bcab0939929ff5c7709f843c5c4dd158949285d0";
const ERG = 1_000_000_000n;
const TX_FEE = 1_100_000n;

const mocks = vi.hoisted(() => ({
  address: "",
  height: 0,
  boxes: [] as Box<Amount>[]
}));

vi.mock("@/stores/walletStore", () => ({
  useWalletStore: () => ({
    id: 1,
    type: "standard",
    publicKey: "pk",
    changeAddress: { index: 0 },
    get addresses() {
      return [{ script: mocks.address }];
    }
  })
}));
vi.mock("@/stores/chainStore", () => ({
  useChainStore: () => ({
    get height() {
      return mocks.height;
    }
  })
}));
vi.mock("@/common/objectPool", () => ({
  hdKeyPool: { get: () => ({ deriveAddress: () => ({ script: mocks.address }) }) }
}));
vi.mock("@/chains/ergo/services/hergmesService", () => ({}));
vi.mock("@/stores/boxesStore", () => ({
  useBoxesStore: () => ({
    spendable: async () => ({ all: mocks.boxes, confirmed: mocks.boxes, unconfirmed: [] })
  })
}));
vi.mock("@/chains/ergo/babelFees", () => ({}));

let chain: MockChain;
let user: KeyedMockChainParty;

beforeEach(() => {
  chain = new MockChain({ height: poolBox.creationHeight + 1000 });
  user = chain.newParty("user");
  user.addBalance({ nanoergs: 100n * ERG });

  mocks.address = user.address.encode();
  mocks.height = chain.height;
  mocks.boxes = user.utxos.toArray();
});

function parsed(box: Box<Amount> = poolBox): ErgoDexPool {
  const pool = parseErgoDexPool(box);
  if (!pool) throw new Error("not a pool");
  return pool;
}

describe("createSwapTransaction", () => {
  it("swaps through an ErgoDEX pool", async () => {
    chain.addParty(ERGODEX_N2T_POOL_TREE, "pool").addUTxOs(poolBox);
    const pool = parsed();
    // the network and service fees come out of the 10 ERG
    const net = 10n * ERG - TX_FEE;
    const quote = quoteSwap(pool, "ergToToken", net - (net * 9n) / 1000n) as bigint;

    const tx = await createSwapTransaction(
      { fromTokenId: ERG_TOKEN_ID, toTokenId: SIGUSD, amountIn: 10n * ERG, txFee: TX_FEE },
      quote,
      () => [ergoDexVenue(pool)]
    );

    expect(chain.execute(tx, { signers: [user] })).toBe(true);
    expect(user.balance.tokens).toEqual([{ tokenId: SIGUSD, amount: quote }]);
    expect(user.balance.nanoergs).toBe(100n * ERG - 10n * ERG);
  });

  it("mints through the SigmaUSD bank", async () => {
    chain.addParty(snapshot.bank.ergoTree, "bank").addUTxOs(snapshot.bank);
    chain.addParty(snapshot.oracle.ergoTree, "oracle").addUTxOs(snapshot.oracle);
    const bank = createBank(snapshot.bank, snapshot.oracle);

    const request = {
      fromTokenId: ERG_TOKEN_ID,
      toTokenId: SIGRSV,
      amountIn: 10n * ERG,
      txFee: TX_FEE
    };
    const tx = await createSwapTransaction(request, 1n, () => [sigmaUsdVenue(bank)]);

    expect(chain.execute(tx, { signers: [user] })).toBe(true);
    expect(user.balance.tokens[0].tokenId).toBe(SIGRSV);
    // no more than the ERG asked for, plus the network fee
    expect(user.balance.nanoergs).toBeGreaterThanOrEqual(100n * ERG - 10n * ERG - TX_FEE);
  });

  it.each(["ergodex", "sigmausd"] as const)(
    "sells SigUSD for ERG through %s, paying exactly the quote",
    async (kind) => {
      user.addBalance({ tokens: [{ tokenId: SIGUSD, amount: 10_000n }] });
      mocks.boxes = user.utxos.toArray();
      chain.addParty(ERGODEX_N2T_POOL_TREE, "pool").addUTxOs(poolBox);
      chain.addParty(snapshot.bank.ergoTree, "bank").addUTxOs(snapshot.bank);
      chain.addParty(snapshot.oracle.ergoTree, "oracle").addUTxOs(snapshot.oracle);
      const sources = () =>
        kind === "ergodex"
          ? [ergoDexVenue(parsed())]
          : [sigmaUsdVenue(createBank(snapshot.bank, snapshot.oracle))];

      const request = {
        fromTokenId: SIGUSD,
        toTokenId: ERG_TOKEN_ID,
        amountIn: 10_000n,
        txFee: TX_FEE
      };
      const route = bestRoute(request, sources());
      expect(route?.venue.kind).toBe(kind);

      const before = user.balance.nanoergs;
      const tx = await createSwapTransaction(request, route?.amountOut ?? 0n, sources);

      expect(chain.execute(tx, { signers: [user] })).toBe(true);
      expect(user.balance.tokens).toEqual([]);
      expect(user.balance.nanoergs - before).toBe(route?.amountOut);
    }
  );

  it("buys an exact amount through an ErgoDEX pool", async () => {
    chain.addParty(ERGODEX_N2T_POOL_TREE, "pool").addUTxOs(poolBox);
    const pool = parsed();
    const request = {
      fromTokenId: ERG_TOKEN_ID,
      toTokenId: SIGUSD,
      amountOut: 1_234n,
      txFee: TX_FEE
    };
    const route = bestRoute(request, [ergoDexVenue(pool)]);
    const amountIn = route?.amountIn ?? 0n;

    const tx = await createSwapTransaction(request, amountIn, () => [ergoDexVenue(pool)]);

    expect(chain.execute(tx, { signers: [user] })).toBe(true);
    expect(user.balance.tokens[0].amount).toBeGreaterThanOrEqual(1_234n);
    expect(user.balance.nanoergs).toBe(100n * ERG - amountIn);
  });

  it("refuses to build when an exact amount got dearer", async () => {
    const pool = parsed();
    const request = {
      fromTokenId: ERG_TOKEN_ID,
      toTokenId: SIGUSD,
      amountOut: 1_234n,
      txFee: TX_FEE
    };
    const quoted = bestRoute(request, [ergoDexVenue(pool)])?.amountIn ?? 0n;
    const [nft, lp, y] = poolBox.assets;
    const moved = parsed({
      ...poolBox,
      value: (BigInt(poolBox.value) + 10_000n * ERG).toString(),
      assets: [nft, lp, { ...y, amount: BigInt(y.amount) - 150_000n }]
    });

    await expect(
      createSwapTransaction(request, quoted, () => [ergoDexVenue(moved)])
    ).rejects.toThrow(PriceChangedError);
  });

  it("refuses to build when the price moved against the quote", async () => {
    const pool = parsed();
    const quote = quoteSwap(pool, "ergToToken", 10n * ERG) as bigint;
    const [nft, lp, y] = poolBox.assets;
    // someone else bought SigUSD from the pool in the meantime
    const moved = parsed({
      ...poolBox,
      value: (BigInt(poolBox.value) + 10_000n * ERG).toString(),
      assets: [nft, lp, { ...y, amount: BigInt(y.amount) - 150_000n }]
    });

    await expect(
      createSwapTransaction(
        { fromTokenId: ERG_TOKEN_ID, toTokenId: SIGUSD, amountIn: 10n * ERG, txFee: TX_FEE },
        quote,
        () => [ergoDexVenue(moved)]
      )
    ).rejects.toThrow(PriceChangedError);
  });
});
