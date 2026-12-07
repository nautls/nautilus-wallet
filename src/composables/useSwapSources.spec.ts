import type { Amount, Box } from "@fleet-sdk/common";
import { describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { uniqueByName, useSwapSources } from "./useSwapSources";
import ergoDexBox from "@/chains/ergo/swap/venues/fixtures/ergoDexSigUsdPool.json";
import litBox from "@/chains/ergo/swap/venues/fixtures/lithosLitPool.json";

const ERGODEX_SIGUSD_NFT = ergoDexBox.assets[0].tokenId;
const LITHOS_LIT_NFT = litBox.assets[0].tokenId;
const LIT = litBox.assets[1].tokenId;

const mocks = vi.hoisted(() => ({
  wallet: { type: "standard" },
  /** Each subscribed key's pools, as the relay sends them. */
  pools: new Map<string, Box<Amount>[]>()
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
vi.mock("@/dapps/sigma-usd/useSigmaUsdBoxes", async () => {
  const { ref } = await import("vue");
  return {
    useSigmaUsdBoxes: () => ({ bankBox: ref(), oracleBox: ref(), loading: ref(false) })
  };
});

describe("useSwapSources", () => {
  async function sources() {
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
