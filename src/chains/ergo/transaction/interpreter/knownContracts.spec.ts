import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import { buildBabelContract } from "@fleet-sdk/babel-fees-plugin";
import { describe, expect, it } from "vitest";
import { ERGODEX_N2T_POOL_TREE } from "../../dex/ergoDex";
import lithosPool from "../../swap/venues/fixtures/lithosLitPool.json";
import ergoDexPool from "../../swap/venues/fixtures/ergoDexSigUsdPool.json";
import { identifyContract } from "./knownContracts";

describe("identifyContract", () => {
  it.each([
    ["ergoDexPool", ergoDexPool.ergoTree],
    ["sigmaUsdBank", SIGMA_USD_PARAMETERS.contract],
    ["babelFee", buildBabelContract("a".repeat(64))]
  ])("should name the %s contract", (name, ergoTree) => {
    expect(identifyContract(ergoTree)).toBe(name);
  });

  it("should not name an ErgoDEX pool tree with other constants", () => {
    const tree = ERGODEX_N2T_POOL_TREE.replace("d00f", "d10f");
    expect(identifyContract(tree)).toBeUndefined();
  });

  it("should not name other contracts", () => {
    expect(identifyContract(lithosPool.ergoTree)).toBeUndefined();
    expect(identifyContract("10010101d17300")).toBeUndefined();
    expect(identifyContract("not a tree")).toBeUndefined();
  });
});
