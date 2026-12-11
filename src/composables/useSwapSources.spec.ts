import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import type { Amount, Box } from "@fleet-sdk/common";
import { SLong } from "@fleet-sdk/serializer";
import { describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { uniqueByName, useSwapSources } from "./useSwapSources";
import ergoDexBox from "@/chains/ergo/swap/venues/fixtures/ergoDexSigUsdPool.json";
import hodlErgBankBox from "@/chains/ergo/swap/venues/fixtures/hodlErgBankBeforeMint.json";
import litBox from "@/chains/ergo/swap/venues/fixtures/lithosLitPool.json";
import { HODLERG_BANK_NFT, HODLERG_TOKEN_ID } from "@/chains/ergo/dex/hodlErg";
import sigmaUsd from "../../tests/e2e/fixtures/data/sigmausd.json";

const ERGODEX_SIGUSD_NFT = ergoDexBox.assets[0].tokenId;
const LITHOS_LIT_NFT = litBox.assets[0].tokenId;
const LIT = litBox.assets[1].tokenId;
const SIGUSD = ergoDexBox.assets[2].tokenId;
const { stableCoinId, reserveCoinId, nftId: SIGMAUSD_NFT } = SIGMA_USD_PARAMETERS.tokens;

const mocks = vi.hoisted(() => ({
  wallet: { type: "standard" },
  /** Each subscribed key's pools, as the relay sends them. */
  pools: new Map<string, Box<Amount>[]>(),
  /** The box `useRelayBox` finds for each singleton token. */
  boxes: new Map<string, object>(),
  /** Whether each `useRelayBox` is still waiting on its first read. */
  boxesLoading: false
}));

vi.mock("@/stores/walletStore", () => ({ useWalletStore: () => mocks.wallet }));
vi.mock("@/stores/relayStore", () => ({
  useRelayStore: () => ({
    relay: {},
    follow(key: object, listener: (state: object) => void) {
      const boxes = mocks.pools.get(JSON.stringify(key)) ?? [];
      listener({ phase: "live", boxes: { spendable: boxes, confirmed: boxes } });
      return () => {};
    }
  })
}));
vi.mock("@/composables/useRelayBox", async () => {
  const { shallowRef, ref } = await import("vue");
  return {
    useRelayBox: (tokenId: string) => ({
      box: shallowRef(mocks.boxes.get(tokenId)),
      loading: ref(mocks.boxesLoading)
    })
  };
});

describe("useSwapSources", () => {
  async function sources(boxes: Record<string, object> = {}, boxesLoading = false) {
    mocks.boxes = new Map(Object.entries(boxes));
    mocks.boxesLoading = boxesLoading;
    const { ERGODEX_POOLS_KEY, LITHOS_POOLS_KEY } =
      await import("@/chains/ergo/services/assetPricingService");
    mocks.pools.set(JSON.stringify(ERGODEX_POOLS_KEY), [ergoDexBox]);
    mocks.pools.set(JSON.stringify(LITHOS_POOLS_KEY), [litBox]);
    return useSwapSources();
  }

  it("swaps through both ErgoDEX and Lithos pools", async () => {
    mocks.wallet = reactive({ type: "standard" });
    const { venues, listed } = await sources();

    expect(venues.value.map((v) => v.id)).toEqual([ERGODEX_SIGUSD_NFT, LITHOS_LIT_NFT]);
    expect(listed.value.get(LIT)).toBe(2_507_989_209_576n);
  });

  it("leaves Lithos out for Ledger wallets, which can't sign its pools", async () => {
    mocks.wallet = reactive({ type: "ledger" });
    const { venues, listed } = await sources();

    expect(venues.value.map((v) => v.kind)).toEqual(["ergodex"]);
    expect(listed.value.has(LIT)).toBe(false);

    mocks.wallet.type = "standard";
    await nextTick();
    expect(venues.value.map((v) => v.kind)).toEqual(["ergodex", "lithos"]);
  });

  it("lists nothing until the banks have loaded too", async () => {
    mocks.wallet = reactive({ type: "standard" });
    const { venues, listed, loading } = await sources({}, true);

    expect(loading.value).toBe(true);
    expect(venues.value).toHaveLength(2);
    expect(listed.value.size).toBe(0);
  });

  it("ranks hodlERG by the ERG its bank holds", async () => {
    mocks.wallet = reactive({ type: "standard" });
    const { listed } = await sources({ [HODLERG_BANK_NFT]: hodlErgBankBox });

    expect(listed.value.get(HODLERG_TOKEN_ID)).toBe(BigInt(hodlErgBankBox.value));
  });

  it("ranks a SigmaUSD coin by the bank's reserves only while the bank mints it", async () => {
    mocks.wallet = reactive({ type: "standard" });
    const pool = BigInt(ergoDexBox.value);
    const bank = (rate: string) => ({
      [SIGMAUSD_NFT]: sigmaUsd.bank,
      [SIGMA_USD_PARAMETERS.oracle.nftId]: {
        ...sigmaUsd.oracle,
        additionalRegisters: { ...sigmaUsd.oracle.additionalRegisters, R4: rate }
      }
    });

    // at the snapshot's 308% the bank mints SigRSV but not SigUSD, left to its pool
    let { listed } = await sources(bank(sigmaUsd.oracle.additionalRegisters.R4));
    expect(SIGUSD).toBe(stableCoinId);
    expect(listed.value.get(stableCoinId)).toBe(pool);
    expect(listed.value.get(reserveCoinId)).toBeGreaterThan(pool);

    // at about 500% it mints both, its reserves deeper than the pool
    ({ listed } = await sources(bank(SLong(1_850_000_000n).toHex())));
    expect(listed.value.get(stableCoinId)).toBe(listed.value.get(reserveCoinId));
    expect(listed.value.get(stableCoinId)).toBeGreaterThan(pool);
  });
});

const NAMES: Record<string, string | undefined> = {
  real: "SigUSD",
  fake: " sig usd ",
  wide: "ｓｉｇＵＳＤ",
  invisible: "Sig\u200BUSD",
  accented: "SïgUSD",
  knownUnlisted: "Comet",
  cometFake: "COMET",
  deep: "Token",
  shallow: "TOKEN",
  other: "Other",
  unnamed: undefined
};

const KNOWN = new Set(["real", "knownUnlisted"]);

describe("uniqueByName", () => {
  it("never lets a token take a known token's name, listed or not", () => {
    const listed = new Map([
      ["fake", 1_000_000n],
      ["wide", 1_000_000n],
      ["invisible", 1_000_000n],
      ["accented", 1_000_000n],
      // a known token with a shallow pool still keeps its name
      ["real", 1n],
      ["cometFake", 1_000_000n]
    ]);

    expect(uniqueByName(listed, (id) => NAMES[id], KNOWN)).toEqual(["real"]);
  });

  it("keeps the deepest of other tokens sharing a name, and every unnamed one", () => {
    const listed = new Map([
      ["shallow", 100n],
      ["deep", 200n],
      ["other", 1n],
      ["unnamed", 1n]
    ]);

    expect(uniqueByName(listed, (id) => NAMES[id], KNOWN).sort()).toEqual(
      ["deep", "other", "unnamed"].sort()
    );
  });
});
