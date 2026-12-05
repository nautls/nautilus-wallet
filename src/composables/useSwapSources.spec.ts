import { describe, expect, it, vi } from "vitest";
import { uniqueByName } from "./useSwapSources";

vi.mock("@/stores/relayStore", () => ({}));
vi.mock("@/dapps/sigma-usd/useSigmaUsdBoxes", () => ({}));

const NAMES: Record<string, string | undefined> = {
  real: "SigUSD",
  fake: " sigusd ",
  deep: "Token",
  shallow: "TOKEN",
  other: "Other",
  unnamed: undefined
};

describe("uniqueByName", () => {
  it("keeps the deepest token of each name and every unnamed one", () => {
    const listed = new Map([
      ["fake", 5_000n],
      ["real", 2n ** 63n],
      ["shallow", 100n],
      ["deep", 200n],
      ["other", 1n],
      ["unnamed", 1n]
    ]);

    expect(uniqueByName(listed, (id) => NAMES[id]).sort()).toEqual(
      ["deep", "other", "real", "unnamed"].sort()
    );
  });
});
