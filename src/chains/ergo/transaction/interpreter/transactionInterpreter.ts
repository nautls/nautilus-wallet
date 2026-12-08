import {
  extractTokenIdFromBabelContract,
  getTokenPrice,
  isValidBabelBox,
  isValidBabelContract
} from "@fleet-sdk/babel-fees-plugin";
import {
  type BoxSummary,
  EIP12UnsignedInput,
  EIP12UnsignedTransaction,
  isEmpty,
  some,
  TokenAmount,
  utxoDiff,
  utxoSum
} from "@fleet-sdk/common";
import { ErgoAddress } from "@fleet-sdk/core";
import { groupBy } from "es-toolkit";
import { type BigNumber, bn, decimalize, sumBy } from "@/common/bigNumber";
import {
  ERG_TOKEN_ID,
  MAINNET_MINER_FEE_TREE,
  P2PK_TREE_PREFIX,
  SERVICE_FEE_ADDRESS
} from "@/constants/ergo";
import { ErgoBoxCandidate, Token } from "@/types/connector";
import { AssetsMetadataMap } from "@/types/internal";
import { addressFromErgoTree } from "../../addresses";
import { findMintedToken, MintedToken } from "./mintedToken";
import { ContractChange, OutputAsset, OutputInterpreter } from "./outputInterpreter";

export class TransactionInterpreter {
  private _tx!: EIP12UnsignedTransaction;

  /** Outputs back to the wallet that only carry what it already held: never shown. */
  private _changeBoxes!: ErgoBoxCandidate[];
  /** Outputs back to the wallet that carry what it gains, to show where that lands. */
  private _receivingBoxes!: ErgoBoxCandidate[];
  private _feeBox?: ErgoBoxCandidate;
  private _sendingBoxes!: ErgoBoxCandidate[];
  private _metadata!: AssetsMetadataMap;
  private _addresses!: string[];
  private _burningBalance!: OutputAsset[];
  private _ownInputs!: EIP12UnsignedInput[];
  private _ownOutputs!: ErgoBoxCandidate[];
  private _totalIncoming!: OutputAsset[];
  private _totalLeaving!: OutputAsset[];
  private _minted?: MintedToken;
  /** Third-party contracts spent and recreated here, by tree, with their net change. */
  private _contractChanges!: Map<string, ContractChange>;
  /** Babel boxes that only pay the fee. */
  private _babelFeeTrees!: Set<string>;
  private _usesContracts!: boolean;
  private _serviceFee!: OutputAsset[];
  private _feeAssets!: OutputAsset[];

  constructor(tx: EIP12UnsignedTransaction, ownAddresses: string[], metadata: AssetsMetadataMap) {
    this._tx = tx;
    this._addresses = ownAddresses;
    this._metadata = metadata;
    this._feeBox = tx.outputs.find((b) => isMinerFeeContract(b.ergoTree));
    this._minted = findMintedToken(tx.inputs, tx.outputs);

    const isOwnErgoTree = (tree: string) => this._addresses.includes(addressFromErgoTree(tree));

    this._ownInputs = tx.inputs.filter((b) => isOwnErgoTree(b.ergoTree));
    this._ownOutputs = tx.outputs.filter((b) => isOwnErgoTree(b.ergoTree));
    const ownDiff = utxoDiff(utxoSum(this._ownOutputs), utxoSum(this._ownInputs));
    const total = splitDiff(ownDiff, this._metadata, this._minted);
    this._totalIncoming = total.increased;
    this._totalLeaving = total.decreased;

    const receiving = findReceivingBoxes(this._ownOutputs, ownDiff);
    this._receivingBoxes = this._ownOutputs.filter((box) => receiving.has(box));
    this._changeBoxes = this._findChangeCandidates().filter((box) => !receiving.has(box));
    this._sendingBoxes = tx.outputs.filter(
      (output) =>
        output !== this._feeBox && !receiving.has(output) && !this._changeBoxes.includes(output)
    );

    this._contractChanges = this._findContractChanges(isOwnErgoTree);
    this._babelFeeTrees = this._findBabelFeeTrees();

    const showsNothing =
      isEmpty(this._receivingBoxes) &&
      this._sendingBoxes.every((box) => this._babelFeeTrees.has(box.ergoTree));
    if (showsNothing && some(this._changeBoxes)) {
      this._sendingBoxes = [...this._changeBoxes, ...this._sendingBoxes];
      this._changeBoxes = [];
    }
    this._usesContracts = [...tx.inputs, ...tx.outputs].some(
      (box) =>
        !isMinerFeeContract(box.ergoTree) &&
        !this._babelFeeTrees.has(box.ergoTree) &&
        !isP2PK(box.ergoTree)
    );
    this._serviceFee = mergeAssets(
      this._sendingBoxes
        .filter((box) => this._isServiceFee(box))
        .flatMap((box) => this._interpret(box).assets)
    );
    this._feeAssets = this._calcFeeAssets();
    this._calcBurningBalance();
  }

  public get raw(): EIP12UnsignedTransaction {
    return this._tx;
  }

  public get from(): string[] {
    return this._tx.inputs.map((b) => addressFromErgoTree(b.ergoTree));
  }

  public get to(): string[] | undefined {
    return this._sendingBoxes?.map((b) => addressFromErgoTree(b.ergoTree));
  }

  public get change(): ErgoBoxCandidate[] {
    return this._changeBoxes;
  }

  public get receiving(): OutputInterpreter[] {
    return this._receivingBoxes.map((box) => this._interpret(box));
  }

  public get sending(): OutputInterpreter[] {
    const outputs: OutputInterpreter[] = [];
    const interpretedTrees = new Set<string>();

    for (const box of this._sendingBoxes) {
      if (this._isServiceFee(box) || this._babelFeeTrees.has(box.ergoTree)) continue;

      const change = this._contractChanges.get(box.ergoTree);
      if (!change) {
        outputs.push(this._interpret(box));
      } else if (!interpretedTrees.has(box.ergoTree)) {
        interpretedTrees.add(box.ergoTree);
        outputs.push(this._interpret(box, change));
      }
    }

    return outputs;
  }

  public get burning(): OutputAsset[] | undefined {
    if (isEmpty(this._burningBalance)) return;
    return this._burningBalance;
  }

  /** Where the service fee is paid, in the network's own address format. */
  public get serviceFeeAddress(): string {
    return SERVICE_FEE_RECEIVER;
  }

  /**
   * What is paid to Nautilus for swaps and SigmaUSD trades. Without a contract in the
   * transaction, the address is just another recipient.
   */
  public get serviceFee(): OutputAsset[] {
    return this._serviceFee;
  }

  /**
   * What the fee costs the wallet: the tokens paid to Babel boxes for the ERG they release,
   * when there are any, or else the fee box's ERG.
   */
  public get feeAssets(): OutputAsset[] {
    return this._feeAssets;
  }

  /** The token minted by this transaction, if any. */
  public get minting(): MintedToken | undefined {
    return this._minted;
  }

  public get totalIncoming(): OutputAsset[] {
    return this._totalIncoming;
  }

  public get totalLeaving(): OutputAsset[] {
    return this._totalLeaving;
  }

  private _interpret(box: ErgoBoxCandidate, contractChange?: ContractChange): OutputInterpreter {
    return new OutputInterpreter(
      box,
      this._metadata,
      this._addresses,
      this._minted,
      contractChange
    );
  }

  private _calcFeeAssets(): OutputAsset[] {
    const paid = [...this._babelFeeTrees].flatMap(
      (tree) => this._contractChanges.get(tree)?.gained ?? []
    );
    if (isEmpty(paid)) return this._feeBox ? this._interpret(this._feeBox).assets : [];

    return mergeAssets(paid);
  }

  private _isServiceFee(box: ErgoBoxCandidate): boolean {
    return this._usesContracts && box.ergoTree === SERVICE_FEE_TREE;
  }

  /**
   * Third-party scripts that are spent and recreated in this transaction. Their outputs
   * carry the contract's whole balance, so showing them as sent would overstate what
   * the transaction moves.
   */
  private _findContractChanges(
    isOwnErgoTree: (tree: string) => boolean
  ): Map<string, ContractChange> {
    const spentTrees = new Set(this._tx.inputs.map((input) => input.ergoTree));
    const changes = new Map<string, ContractChange>();
    for (const { ergoTree: tree } of this._sendingBoxes) {
      if (changes.has(tree) || !spentTrees.has(tree) || isOwnErgoTree(tree) || isP2PK(tree)) {
        continue;
      }
      changes.set(tree, this._contractChange(tree));
    }

    return changes;
  }

  /**
   * Babel boxes are taken as paying the fee only when, together, they release at least the
   * fee (more tops up change to the minimum box value), and each takes only its own token, no
   * more of it than its price asks. Anyone can deploy a Babel box, so anything else is shown
   * as a swap with its address.
   */
  private _findBabelFeeTrees(): Set<string> {
    const trees = new Set<string>();
    let released = 0n;
    for (const tree of this._contractChanges.keys()) {
      if (!isValidBabelContract(tree)) continue;

      const spent = this._tx.inputs.filter((input) => input.ergoTree === tree);
      const diff = this._treeDiff(tree);
      if (!isBabelFeePayment(tree, diff, spent)) continue;

      trees.add(tree);
      released -= diff.nanoErgs;
    }

    return released >= BigInt(this._feeBox?.value ?? 0) ? trees : new Set();
  }

  /** What a tree's outputs hold over its inputs. */
  private _treeDiff(ergoTree: string): BoxSummary {
    const ofTree = (b: { ergoTree: string }) => b.ergoTree === ergoTree;
    return utxoDiff(
      utxoSum(this._tx.outputs.filter(ofTree)),
      utxoSum(this._tx.inputs.filter(ofTree))
    );
  }

  private _contractChange(ergoTree: string): ContractChange {
    const diff = this._treeDiff(ergoTree);
    const { increased, decreased } = splitDiff(diff, this._metadata, this._minted);

    const flow =
      some(increased) && some(decreased)
        ? "swap"
        : some(increased)
          ? "deposit"
          : some(decreased)
            ? "withdrawal"
            : "update";

    const incoming = new Set(this._totalIncoming.map((asset) => asset.tokenId));
    const releasedToWallet = decreased.every((asset) => incoming.has(asset.tokenId));

    return { flow, gained: increased, released: decreased, releasedToWallet };
  }

  private _calcBurningBalance() {
    const inputTotals = this._sumTokens(
      this._tx.inputs
        .filter((x) => x.assets)
        .map((x) => x.assets)
        .flat()
    );

    if (!inputTotals) {
      this._burningBalance = [];
      return;
    }

    const outputTotals = this._sumTokens(
      this._tx.outputs
        .filter((x) => x.assets)
        .map((x) => x.assets)
        .flat()
    );
    if (outputTotals) {
      for (const key in outputTotals) {
        if (!inputTotals[key]) continue;
        inputTotals[key] = inputTotals[key].minus(outputTotals[key]);
      }
    }

    this._burningBalance = Object.keys(inputTotals)
      .map((key) => {
        const metadata = this._metadata.get(key);
        return {
          tokenId: key,
          amount: decimalize(inputTotals[key], metadata?.decimals ?? 0),
          metadata
        };
      })
      .filter((x) => x.amount.isGreaterThan(0));
  }

  private _sumTokens(assets: Token[]) {
    if (isEmpty(assets)) return;

    const groups = groupBy(
      assets.map((x) => {
        return { tokenId: x.tokenId, amount: bn(x.amount) };
      }),
      (x) => x.tokenId
    );

    const totals: { [tokenId: string]: BigNumber } = {};
    for (const key in groups) {
      totals[key] = sumBy(groups[key], (x) => x.amount);
    }

    return totals;
  }

  /**
   * Nautilus puts change after the fee box, so when own outputs follow it, those before it are
   * payments to the user's own addresses. Other builders put the fee box last; there, when
   * anyone else is paid, every own output may be change, as change can't be told apart from a
   * payment to oneself by what it holds.
   */
  private _findChangeCandidates(): ErgoBoxCandidate[] {
    if (isEmpty(this._ownInputs)) return [];

    if (this._feeBox) {
      const after = this._tx.outputs.slice(this._tx.outputs.indexOf(this._feeBox) + 1);
      const changeAfterFee = this._ownOutputs.filter((output) => after.includes(output));
      if (some(changeAfterFee)) return changeAfterFee;
    }

    const paysOthers = this._tx.outputs.some(
      (output) => output !== this._feeBox && !this._ownOutputs.includes(output)
    );
    return paysOthers ? this._ownOutputs : [];
  }
}

/**
 * A Babel box that only takes tokens and releases ERG is paying the fee. Anything else, such
 * as ERG put into it, is shown like any other contract, so no value moves out of sight.
 */
function isBabelFeePayment(
  ergoTree: string,
  diff: BoxSummary,
  spent: EIP12UnsignedInput[]
): boolean {
  if (diff.nanoErgs >= 0n || diff.tokens.length !== 1) return false;

  const [paid] = diff.tokens;
  if (paid.tokenId !== extractTokenIdFromBabelContract(ergoTree) || paid.amount <= 0n) {
    return false;
  }

  const boxes = spent.filter((box) => isValidBabelBox(box));
  if (boxes.length !== spent.length || isEmpty(boxes)) return false;

  const lowestPrice = boxes.map(getTokenPrice).reduce((a, b) => (b < a ? b : a));
  return paid.amount * lowestPrice <= -diff.nanoErgs;
}

/**
 * Nothing marks change in a transaction, and change can also hold what the wallet gains, as
 * when bought ERG is left for it. So an own output is taken as receiving when it holds
 * exactly what is gained of an asset, or else when it holds at least that much. Failing both,
 * every own output holding the asset is, so a gain is never left out of sight. ERG needs the
 * second step most: every box holds some, so the last one would show them all.
 */
function findReceivingBoxes(
  ownOutputs: ErgoBoxCandidate[],
  ownDiff: BoxSummary
): Set<ErgoBoxCandidate> {
  const gains = ownDiff.tokens
    .filter((token) => token.amount > 0n)
    .map((token) => ({
      amount: token.amount,
      heldBy: (box: ErgoBoxCandidate) => utxoSum([box], token.tokenId)
    }));
  if (ownDiff.nanoErgs > 0n) {
    gains.push({ amount: ownDiff.nanoErgs, heldBy: (box) => BigInt(box.value) });
  }

  const receiving = new Set<ErgoBoxCandidate>();
  for (const gain of gains) {
    const holders = ownOutputs.filter((box) => gain.heldBy(box) > 0n);
    const exact = holders.find((box) => gain.heldBy(box) === gain.amount);
    const covering = holders.filter((box) => gain.heldBy(box) >= gain.amount);
    const chosen = exact ? [exact] : some(covering) ? covering : holders;
    for (const box of chosen) receiving.add(box);
  }

  return receiving;
}

function mergeAssets(assets: OutputAsset[]): OutputAsset[] {
  const merged = new Map<string, OutputAsset>();
  for (const asset of assets) {
    const existing = merged.get(asset.tokenId);
    merged.set(
      asset.tokenId,
      existing ? { ...existing, amount: existing.amount.plus(asset.amount) } : asset
    );
  }

  return [...merged.values()];
}

/** Splits a balance difference into positive and negative parts, with ERG first. */
function splitDiff(
  diff: BoxSummary,
  metadata: AssetsMetadataMap,
  minted?: MintedToken
): { increased: OutputAsset[]; decreased: OutputAsset[] } {
  const increased = diff.tokens
    .filter((t) => t.amount > 0n)
    .map((t) => mapToken(t, metadata, minted));
  const decreased = diff.tokens
    .filter((t) => t.amount < 0n)
    .map((t) => mapToken({ tokenId: t.tokenId, amount: -t.amount }, metadata));

  if (diff.nanoErgs > 0n) {
    increased.unshift(mapToken({ tokenId: ERG_TOKEN_ID, amount: diff.nanoErgs }, metadata));
  } else if (diff.nanoErgs < 0n) {
    decreased.unshift(mapToken({ tokenId: ERG_TOKEN_ID, amount: -diff.nanoErgs }, metadata));
  }

  return { increased, decreased };
}

function mapToken(
  token: TokenAmount<bigint>,
  metadataMap: AssetsMetadataMap,
  minted?: MintedToken
): OutputAsset {
  // a token being minted has no known metadata yet, so it's read from the minting box
  const minting = minted?.tokenId === token.tokenId ? minted : undefined;
  const metadata = minting ? minting.metadata : metadataMap.get(token.tokenId);

  return {
    tokenId: token.tokenId,
    amount: decimalize(bn(token.amount.toString()), metadata?.decimals ?? 0),
    metadata,
    minting
  };
}

const SERVICE_FEE_TREE = ErgoAddress.decode(SERVICE_FEE_ADDRESS).ergoTree;
const SERVICE_FEE_RECEIVER = addressFromErgoTree(SERVICE_FEE_TREE);

function isP2PK(ergoTree: string) {
  return ergoTree.startsWith(P2PK_TREE_PREFIX);
}

function isMinerFeeContract(ergoTree: string) {
  return ergoTree === MAINNET_MINER_FEE_TREE;
}
