import { buildBabelContract } from "@fleet-sdk/babel-fees-plugin";
import { EIP12UnsignedInput, EIP12UnsignedTransaction } from "@fleet-sdk/common";
import { describe, expect, it } from "vitest";
import { ErgoAddress } from "@fleet-sdk/core";
import { hex } from "@fleet-sdk/crypto";
import { SGroupElement, SLong, SSigmaProp } from "@fleet-sdk/serializer";
import {
  ERG_DECIMALS,
  ERG_TOKEN_ID,
  MAINNET_MINER_FEE_TREE,
  SERVICE_FEE_ADDRESS
} from "@/constants/ergo";
import { ErgoBoxCandidate } from "@/types/connector";
import { AssetsMetadataMap } from "@/types/internal";
import { addressFromErgoTree } from "../../addresses";
import { ERGODEX_N2T_POOL_TREE } from "../../dex/ergoDex";
import { TransactionInterpreter } from "./transactionInterpreter";

const OWN_TREE = "0008cd" + "02".padEnd(66, "a");
const OTHER_TREE = "0008cd" + "03".padEnd(66, "b");
const CONTRACT_TREE = "10010101d17300";
const TOKEN_A = "a".repeat(64);
const TOKEN_B = "b".repeat(64);
const FEE = 1_100_000n;
const METADATA: AssetsMetadataMap = new Map([
  [ERG_TOKEN_ID, { name: "ERG", decimals: ERG_DECIMALS }]
]);

type Assets = Record<string, bigint>;

let boxCount = 0;
function input(ergoTree: string, value: bigint, assets: Assets = {}): EIP12UnsignedInput {
  const boxId = (boxCount++).toString(16).padStart(64, "0");
  return {
    ...output(ergoTree, value, assets),
    boxId,
    transactionId: boxId,
    index: 0,
    extension: {}
  };
}

const BABEL_TREE = buildBabelContract(TOKEN_A);
const BABEL_OWNER = SSigmaProp(
  SGroupElement(hex.decode("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"))
).toHex();

/** A Babel box selling ERG for TOKEN_A at `price` nanoERG per token. */
function babelInput(value: bigint, price: bigint): EIP12UnsignedInput {
  return {
    ...input(BABEL_TREE, value),
    additionalRegisters: { R4: BABEL_OWNER, R5: SLong(price).toHex() }
  };
}

function output(ergoTree: string, value: bigint, assets: Assets = {}): ErgoBoxCandidate {
  return {
    ergoTree,
    value: value.toString(),
    assets: Object.entries(assets).map(([tokenId, amount]) => ({
      tokenId,
      amount: amount.toString()
    })),
    creationHeight: 1,
    additionalRegisters: {}
  } as ErgoBoxCandidate;
}

function interpret(
  inputs: EIP12UnsignedInput[],
  outputs: ErgoBoxCandidate[],
  { fee = FEE, changeAfterFee = [] as ErgoBoxCandidate[] } = {}
) {
  const tx = {
    inputs,
    dataInputs: [],
    outputs: [...outputs, output(MAINNET_MINER_FEE_TREE, fee), ...changeAfterFee]
  } as unknown as EIP12UnsignedTransaction;

  return new TransactionInterpreter(tx, [addressFromErgoTree(OWN_TREE)], METADATA);
}

const amounts = (assets: { tokenId: string; amount: { toString(): string } }[]) =>
  Object.fromEntries(assets.map((a) => [a.tokenId, a.amount.toString()]));

describe("TransactionInterpreter", () => {
  it("should show the whole box sent to an address", () => {
    const tx = interpret(
      [input(OWN_TREE, 10_000_000_000n, { [TOKEN_A]: 50n })],
      [
        output(OTHER_TREE, 1_000_000_000n, { [TOKEN_A]: 20n }),
        output(OWN_TREE, 8_998_900_000n, { [TOKEN_A]: 30n })
      ]
    );

    expect(tx.sending).toHaveLength(1);
    expect(tx.sending[0].contractFlow).toBeUndefined();
    expect(amounts(tx.sending[0].assets)).toEqual({ [ERG_TOKEN_ID]: "1", [TOKEN_A]: "20" });
  });

  it("should show only what is added to a contract that is spent and recreated", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 1_000_000n }),
        input(OWN_TREE, 2_000_000_000n, { [TOKEN_A]: 10n })
      ],
      [
        output(CONTRACT_TREE, 6_000_000_000n, { [TOKEN_A]: 1_000_010n }),
        output(OWN_TREE, 998_900_000n)
      ]
    );

    expect(tx.sending).toHaveLength(1);
    expect(tx.sending[0].contractFlow).toBe("deposit");
    expect(amounts(tx.sending[0].assets)).toEqual({ [ERG_TOKEN_ID]: "1", [TOKEN_A]: "10" });
    expect(amounts(tx.totalLeaving)).toEqual({ [ERG_TOKEN_ID]: "1.0011", [TOKEN_A]: "10" });
  });

  it("should show what a contract releases", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 1_000n }),
        input(OWN_TREE, 1_000_000_000n)
      ],
      [
        output(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 900n }),
        output(OWN_TREE, 998_900_000n, { [TOKEN_A]: 100n })
      ]
    );

    const contract = tx.sending.filter((o) => o.contractFlow);
    expect(contract).toHaveLength(1);
    expect(contract[0].contractFlow).toBe("withdrawal");
    expect(amounts(contract[0].assets)).toEqual({ [TOKEN_A]: "100" });
  });

  it("should show a contract that gains and releases assets as a swap", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 1_000n }),
        input(OWN_TREE, 3_000_000_000n, { [TOKEN_B]: 7n })
      ],
      [
        output(CONTRACT_TREE, 7_000_000_000n, { [TOKEN_A]: 900n, [TOKEN_B]: 7n }),
        output(OWN_TREE, 998_900_000n, { [TOKEN_A]: 100n })
      ]
    );

    const contract = tx.sending.filter((o) => o.contractFlow);
    expect(contract).toHaveLength(1);
    expect(contract[0].contractFlow).toBe("swap");
    expect(contract[0].assets.map((a) => [a.tokenId, a.amount.toString()])).toEqual([
      [ERG_TOKEN_ID, "2"],
      [TOKEN_B, "7"],
      [TOKEN_A, "100"]
    ]);
    expect(contract[0].swapIndex).toBe(2);
  });

  it("should keep a contract whose balance is unchanged, without assets", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 1_000n }),
        input(OWN_TREE, 1_000_000_000n)
      ],
      [output(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 1_000n }), output(OWN_TREE, 998_900_000n)]
    );

    const contract = tx.sending.filter((o) => o.contractFlow);
    expect(contract).toHaveLength(1);
    expect(contract[0].contractFlow).toBe("update");
    expect(contract[0].assets).toEqual([]);
    expect(contract[0].receiver).toBe(addressFromErgoTree(CONTRACT_TREE));
  });

  it("should net every box of the same contract together", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 1_000_000_000n, { [TOKEN_A]: 100n }),
        input(CONTRACT_TREE, 1_000_000_000n, { [TOKEN_B]: 100n }),
        input(OWN_TREE, 2_000_000_000n, { [TOKEN_A]: 5n })
      ],
      [
        output(CONTRACT_TREE, 1_000_000_000n, { [TOKEN_A]: 105n }),
        output(CONTRACT_TREE, 2_000_000_000n, { [TOKEN_B]: 100n }),
        output(OWN_TREE, 998_900_000n)
      ]
    );

    expect(tx.sending).toHaveLength(1);
    expect(tx.sending[0].contractFlow).toBe("deposit");
    expect(amounts(tx.sending[0].assets)).toEqual({ [ERG_TOKEN_ID]: "1", [TOKEN_A]: "5" });
  });

  it("should show the whole box sent to a contract that is not spent", () => {
    const tx = interpret(
      [input(OWN_TREE, 10_000_000_000n)],
      [output(CONTRACT_TREE, 1_000_000_000n), output(OWN_TREE, 8_998_900_000n)]
    );

    expect(tx.sending).toHaveLength(1);
    expect(tx.sending[0].contractFlow).toBeUndefined();
    expect(amounts(tx.sending[0].assets)).toEqual({ [ERG_TOKEN_ID]: "1" });
  });

  it("should show the whole box sent back to another wallet it spends from", () => {
    const tx = interpret(
      [input(OTHER_TREE, 3_000_000_000n), input(OWN_TREE, 1_000_000_000n)],
      [output(OTHER_TREE, 3_000_000_000n), output(OWN_TREE, 998_900_000n)]
    );

    const other = tx.sending.find((o) => o.receiver === addressFromErgoTree(OTHER_TREE));
    expect(other?.contractFlow).toBeUndefined();
    expect(amounts(other?.assets ?? [])).toEqual({ [ERG_TOKEN_ID]: "3" });
  });

  it("should name a known contract it swaps with", () => {
    const tx = interpret(
      [
        input(ERGODEX_N2T_POOL_TREE, 5_000_000_000n, { [TOKEN_A]: 1_000n }),
        input(OWN_TREE, 2_000_000_000n)
      ],
      [
        output(ERGODEX_N2T_POOL_TREE, 6_000_000_000n, { [TOKEN_A]: 900n }),
        output(OWN_TREE, 998_900_000n, { [TOKEN_A]: 100n })
      ]
    );

    const pool = tx.sending.find((o) => o.contractFlow);
    expect(pool?.contractFlow).toBe("swap");
    expect(pool?.knownContract).toBe("ergoDexPool");
  });

  it("should take change that also holds what a contract releases as change", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 1_000_000_000n, { [TOKEN_B]: 1n }),
        input(OWN_TREE, 10_000_000_000n, { [TOKEN_A]: 1_000n, [TOKEN_B]: 1n })
      ],
      [
        output(CONTRACT_TREE, 3_000_000_000n, { [TOKEN_A]: 1n }),
        output(OWN_TREE, 7_998_900_000n, { [TOKEN_A]: 999n, [TOKEN_B]: 2n })
      ]
    );

    expect(tx.sending.map((o) => o.contractFlow)).toEqual(["swap"]);
    expect(tx.receiving).toHaveLength(1);
    expect(tx.receiving[0].receiver).toBe(addressFromErgoTree(OWN_TREE));
    expect(amounts(tx.receiving[0].assets)).toEqual({
      [ERG_TOKEN_ID]: "7.9989",
      [TOKEN_A]: "999",
      [TOKEN_B]: "2"
    });
  });

  it("should show only the box a bought token lands in, not change with what was held", () => {
    const tx = interpret(
      [
        input(ERGODEX_N2T_POOL_TREE, 50_000_000_000n, { [TOKEN_A]: 100_000n }),
        input(OWN_TREE, 20_000_000_000n, { [TOKEN_A]: 5n })
      ],
      [
        output(ERGODEX_N2T_POOL_TREE, 60_000_000_000n, { [TOKEN_A]: 99_000n }),
        output(OWN_TREE, 1_000_000n, { [TOKEN_A]: 1_000n }),
        output(OWN_TREE, 9_997_900_000n, { [TOKEN_A]: 5n })
      ]
    );

    expect(tx.receiving).toHaveLength(1);
    expect(amounts(tx.receiving[0].assets)).toEqual({
      [ERG_TOKEN_ID]: "0.001",
      [TOKEN_A]: "1000"
    });
    expect(tx.change.map((box) => box.assets)).toEqual([[{ tokenId: TOKEN_A, amount: "5" }]]);
  });

  it("should not show change that holds nothing the wallet gains", () => {
    const tx = interpret(
      [input(OWN_TREE, 10_000_000_000n, { [TOKEN_A]: 50n })],
      [
        output(OTHER_TREE, 1_000_000_000n, { [TOKEN_A]: 20n }),
        output(OWN_TREE, 8_998_900_000n, { [TOKEN_A]: 30n })
      ]
    );

    expect(tx.change).toHaveLength(1);
    expect(tx.receiving).toEqual([]);
  });

  it("should take change that holds ERG a contract pays out as change", () => {
    const tx = interpret(
      [input(CONTRACT_TREE, 5_000_000_000n), input(OWN_TREE, 1_000_000_000n, { [TOKEN_A]: 10n })],
      [output(CONTRACT_TREE, 3_000_000_000n, { [TOKEN_A]: 10n }), output(OWN_TREE, 2_998_900_000n)]
    );

    expect(tx.sending.map((o) => o.contractFlow)).toEqual(["swap"]);
    expect(amounts(tx.totalIncoming)).toEqual({ [ERG_TOKEN_ID]: "1.9989" });
    expect(tx.receiving).toHaveLength(1);
  });

  it("should show boxes moved between the wallet's own addresses", () => {
    const tx = interpret(
      [input(OWN_TREE, 1_000_000_000n), input(OWN_TREE, 2_000_000_000n)],
      [output(OWN_TREE, 2_998_900_000n)]
    );

    expect(tx.sending).toHaveLength(1);
    expect(tx.sending[0].isReceiving).toBe(true);
  });

  it("should list the tokens paid to Babel boxes as the fee", () => {
    const tx = interpret(
      [
        babelInput(5_000_000_000n, 250_000n),
        babelInput(5_000_000_000n, 250_000n),
        input(OWN_TREE, 1_000_000_000n, { [TOKEN_A]: 10n })
      ],
      [
        output(OTHER_TREE, 1_000_000_000n),
        output(BABEL_TREE, 4_998_500_000n, { [TOKEN_A]: 6n }),
        output(BABEL_TREE, 4_999_000_000n, { [TOKEN_A]: 4n })
      ]
    );

    expect(tx.sending.map((o) => o.receiver)).toEqual([addressFromErgoTree(OTHER_TREE)]);
    expect(amounts(tx.feeAssets)).toEqual({ [TOKEN_A]: "10" });
  });

  it("should show ERG put into a Babel box like any other contract", () => {
    const tx = interpret(
      [babelInput(5_000_000_000n, 1_000_000n), input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 10n })],
      [output(BABEL_TREE, 7_000_000_000n, { [TOKEN_A]: 10n }), output(OWN_TREE, 998_900_000n)]
    );

    const babel = tx.sending.find((o) => o.knownContract === "babelFee");
    expect(babel?.contractFlow).toBe("deposit");
    expect(amounts(babel?.assets ?? [])).toEqual({ [ERG_TOKEN_ID]: "2", [TOKEN_A]: "10" });
    expect(amounts(tx.feeAssets)).toEqual({ [ERG_TOKEN_ID]: "0.0011" });
  });

  it("should list what is paid to the service fee address along a contract as the service fee", () => {
    const serviceTree = ErgoAddress.decode(SERVICE_FEE_ADDRESS).ergoTree;
    const tx = interpret(
      [input(CONTRACT_TREE, 1_000_000_000n), input(OWN_TREE, 3_000_000_000n)],
      [
        output(CONTRACT_TREE, 2_000_000_000n),
        output(serviceTree, 9_000_000n),
        output(OWN_TREE, 1_989_900_000n)
      ]
    );

    expect(tx.sending.map((o) => o.contractFlow)).toEqual(["deposit"]);
    expect(amounts(tx.serviceFee)).toEqual({ [ERG_TOKEN_ID]: "0.009" });
    expect(tx.serviceFeeAddress).toBe(SERVICE_FEE_ADDRESS);
  });

  it("should show a payment to the service fee address alone as to any other wallet", () => {
    const serviceTree = ErgoAddress.decode(SERVICE_FEE_ADDRESS).ergoTree;
    const tx = interpret(
      [input(OWN_TREE, 3_000_000_000n)],
      [output(serviceTree, 9_000_000n), output(OWN_TREE, 2_989_900_000n)]
    );

    expect(tx.sending.map((o) => o.receiver)).toEqual([SERVICE_FEE_ADDRESS]);
    expect(tx.serviceFee).toEqual([]);
  });

  it("should not take a fee paid with Babel boxes as a contract for the service fee", () => {
    const serviceTree = ErgoAddress.decode(SERVICE_FEE_ADDRESS).ergoTree;
    const tx = interpret(
      [babelInput(5_000_000_000n, 110_000n), input(OWN_TREE, 1_000_000_000n, { [TOKEN_A]: 10n })],
      [
        output(serviceTree, 9_000_000n),
        output(BABEL_TREE, 4_998_900_000n, { [TOKEN_A]: 10n }),
        output(OWN_TREE, 991_000_000n)
      ]
    );

    expect(tx.sending.map((o) => o.receiver)).toEqual([SERVICE_FEE_ADDRESS]);
    expect(tx.serviceFee).toEqual([]);
    expect(amounts(tx.feeAssets)).toEqual({ [TOKEN_A]: "10" });
  });

  it("should list no service fee when nothing is paid to it", () => {
    const tx = interpret([input(OWN_TREE, 2_000_000_000n)], [output(OTHER_TREE, 1_998_900_000n)]);
    expect(tx.serviceFee).toEqual([]);
  });

  it("should list the fee box's ERG as the fee without Babel boxes", () => {
    const tx = interpret(
      [input(OWN_TREE, 2_000_000_000n)],
      [output(OTHER_TREE, 1_000_000_000n), output(OWN_TREE, 998_900_000n)]
    );

    expect(amounts(tx.feeAssets)).toEqual({ [ERG_TOKEN_ID]: "0.0011" });
  });

  it("should mark a token minted into a contract as new", () => {
    const first = input(OWN_TREE, 2_000_000_000n);
    const tx = interpret(
      [first, input(CONTRACT_TREE, 1_000_000_000n)],
      [
        output(CONTRACT_TREE, 1_000_000_000n, { [first.boxId]: 1_000n }),
        output(OWN_TREE, 1_998_900_000n)
      ]
    );

    expect(tx.sending[0].contractFlow).toBe("deposit");
    expect(tx.sending[0].isMinting).toBe(true);
  });

  it("should show only the change box bought ERG lands in, not one with leftover tokens", () => {
    const tx = interpret(
      [
        input(CONTRACT_TREE, 100_000_000_000n, { [TOKEN_A]: 1_000n }),
        input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 100n })
      ],
      [
        output(CONTRACT_TREE, 95_000_000_000n, { [TOKEN_A]: 1_050n }),
        output(OWN_TREE, 7_997_900_000n),
        output(OWN_TREE, 1_000_000n, { [TOKEN_A]: 50n })
      ]
    );

    expect(tx.receiving).toHaveLength(1);
    expect(amounts(tx.receiving[0].assets)).toEqual({ [ERG_TOKEN_ID]: "7.9979" });
    expect(tx.change).toHaveLength(1);
  });

  it("should not style a withdrawal to someone else as received", () => {
    const tx = interpret(
      [input(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 500n }), input(OWN_TREE, 1_000_000_000n)],
      [
        output(CONTRACT_TREE, 5_000_000_000n),
        output(OTHER_TREE, 1_000_000n, { [TOKEN_A]: 500n }),
        output(OWN_TREE, 997_900_000n)
      ]
    );

    const contract = tx.sending.find((o) => o.contractFlow);
    expect(contract?.contractFlow).toBe("withdrawal");
    expect(contract?.releasesToWallet).toBe(false);
  });

  it("should style a withdrawal to the wallet as received", () => {
    const tx = interpret(
      [input(CONTRACT_TREE, 5_000_000_000n, { [TOKEN_A]: 500n }), input(OWN_TREE, 1_000_000_000n)],
      [output(CONTRACT_TREE, 5_000_000_000n), output(OWN_TREE, 998_900_000n, { [TOKEN_A]: 500n })]
    );

    expect(tx.sending.find((o) => o.contractFlow)?.releasesToWallet).toBe(true);
  });

  it("should show a payment to an own address next to one to another wallet", () => {
    const tx = interpret(
      [input(OWN_TREE, 20_000_000_000n)],
      [output(OTHER_TREE, 10_000_000_000n), output(OWN_TREE, 5_000_000_000n)],
      { changeAfterFee: [output(OWN_TREE, 4_998_900_000n)] }
    );

    expect(tx.sending.map((o) => amounts(o.assets)[ERG_TOKEN_ID])).toEqual(["10", "5"]);
    expect(tx.change).toHaveLength(1);
  });

  it("should not show change as sent when sending to an own address with a Babel fee", () => {
    const tx = interpret(
      [babelInput(5_000_000_000n, 550_000n), input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 10n })],
      [output(OWN_TREE, 1_000_000_000n), output(BABEL_TREE, 4_998_900_000n, { [TOKEN_A]: 2n })],
      { changeAfterFee: [output(OWN_TREE, 2_000_000_000n, { [TOKEN_A]: 8n })] }
    );

    expect(tx.sending.map((o) => amounts(o.assets))).toEqual([{ [ERG_TOKEN_ID]: "1" }]);
    expect(tx.change).toHaveLength(1);
    expect(amounts(tx.feeAssets)).toEqual({ [TOKEN_A]: "2" });
  });

  it("should list the ERG Babel boxes release on top of the fee as part of the fee swap", () => {
    const tx = interpret(
      [babelInput(5_000_000_000n, 1_000_000n), input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 3n })],
      [
        output(OTHER_TREE, 3_000_000_000n, { [TOKEN_A]: 1n }),
        output(BABEL_TREE, 4_998_000_000n, { [TOKEN_A]: 2n })
      ],
      { changeAfterFee: [output(OWN_TREE, 900_000n)] }
    );

    expect(tx.sending.map((o) => o.receiver)).toEqual([addressFromErgoTree(OTHER_TREE)]);
    expect(amounts(tx.feeAssets)).toEqual({ [TOKEN_A]: "2" });
  });

  it("should show a Babel box that doesn't cover the fee as a swap", () => {
    const tx = interpret(
      [babelInput(5_000_000_000n, 1n), input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 5_000n })],
      [
        output(OTHER_TREE, 1_000_000_000n),
        output(BABEL_TREE, 4_999_995_100n, { [TOKEN_A]: 4_900n }),
        output(OWN_TREE, 1_998_900_000n, { [TOKEN_A]: 100n })
      ]
    );

    const babel = tx.sending.find((o) => o.knownContract === "babelFee");
    expect(babel?.contractFlow).toBe("swap");
    expect(amounts(tx.feeAssets)).toEqual({ [ERG_TOKEN_ID]: "0.0011" });
  });

  it("should show a Babel box paid more tokens than its price asks as a swap", () => {
    const tx = interpret(
      [
        babelInput(5_000_000_000n, 1_000_000n),
        input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 5_000n })
      ],
      [
        output(OTHER_TREE, 3_000_000_000n),
        output(BABEL_TREE, 4_998_900_000n, { [TOKEN_A]: 4_900n }),
        output(OWN_TREE, 1_000_000n, { [TOKEN_A]: 100n })
      ]
    );

    expect(tx.sending.find((o) => o.knownContract === "babelFee")?.contractFlow).toBe("swap");
    expect(amounts(tx.feeAssets)).toEqual({ [ERG_TOKEN_ID]: "0.0011" });
  });

  it("should show a Babel box taking a token other than its own as a swap", () => {
    const tx = interpret(
      [
        babelInput(5_000_000_000n, 550_000n),
        input(OWN_TREE, 3_000_000_000n, { [TOKEN_A]: 2n, [TOKEN_B]: 7n })
      ],
      [
        output(OTHER_TREE, 3_000_000_000n),
        output(BABEL_TREE, 4_998_900_000n, { [TOKEN_A]: 2n, [TOKEN_B]: 7n })
      ]
    );

    expect(tx.sending.find((o) => o.knownContract === "babelFee")?.contractFlow).toBe("swap");
  });
});
