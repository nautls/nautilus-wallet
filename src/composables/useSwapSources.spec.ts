import { describe, expect, it, vi } from "vitest";
import { uniqueByName } from "./useSwapSources";

vi.mock("@/stores/relayStore", () => ({}));
vi.mock("@/dapps/sigma-usd/useSigmaUsdBoxes", () => ({}));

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
