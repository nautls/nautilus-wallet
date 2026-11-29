import { BabelBox, buildBabelContract, isValidBabelBox } from "@fleet-sdk/babel-fees-plugin";
import { Box } from "@fleet-sdk/common";
import { SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { sortBy } from "es-toolkit";
import { useRelayStore } from "@/stores/relayStore";
import { BigNumber, bn } from "@/common/bigNumber";
import { safeSigmaDecode } from "./serialization";

const MIN_BABEL_BOX_VALUE = bn(SAFE_MIN_BOX_VALUE.toString());

export function getNanoErgsPerTokenRate(box: Box): BigNumber {
  const r = safeSigmaDecode<bigint>(box.additionalRegisters.R5);
  if (r?.type.toString() !== "SLong") throw new Error("Invalid babel box");
  return bn(r.data.toString());
}

/** The Babel contract's code, which every token's instance shares: the token id is a constant. */
const BABEL_TEMPLATE =
  "d803d601e30004d602e4c6a70408d603e4c6a7050595e67201d804d604b2a5e4720100d605b2db63087204730000d606db6308a7d60799c1a7c17204d1968302019683050193c27204c2a7938c720501730193e4c672040408720293e4c672040505720393e4c67204060ec5a796830201929c998c7205029591b1720673028cb272067303000273047203720792720773057202";

/** Unspent Babel boxes of the tokens, with the mempool applied. */
export async function fetchBabelBoxes(tokenIds: string[], price = bn(0)): Promise<BabelBox[]> {
  const contracts = new Set(tokenIds.map(buildBabelContract));
  const { spendable } = await useRelayStore().readBoxes({ template: BABEL_TEMPLATE });
  const babelBoxes = (spendable as Box[]).filter(
    (box): box is BabelBox =>
      contracts.has(box.ergoTree) && isValidBabelBox(box) && isPriceAcceptable(box, price)
  );

  return sortBy(babelBoxes, [(box) => box.creationHeight]);
}

function isPriceAcceptable(box: BabelBox, price: BigNumber): boolean {
  const rate = getNanoErgsPerTokenRate(box);
  return rate.gt(0) && rate.gte(price);
}

export function hasSufficientLiquidity(box: BabelBox, tokenUnits: BigNumber): boolean {
  const rate = getNanoErgsPerTokenRate(box);
  if (rate.lte(0) || tokenUnits.lte(0)) return false;

  return tokenUnits.times(rate).plus(MIN_BABEL_BOX_VALUE).lte(box.value.toString());
}

export function canCoverNanoErgs(box: BabelBox, nanoErgs: BigNumber): boolean {
  const rate = getNanoErgsPerTokenRate(box);
  if (rate.lte(0) || nanoErgs.lte(0)) return false;

  const tokenUnits = nanoErgs.div(rate).integerValue(BigNumber.ROUND_UP);
  return hasSufficientLiquidity(box, tokenUnits);
}

/**
 * select a box with enough ERG balance and best rate
 *
 * @param boxes Unspent babel boxes
 * @param amount Undecimalized amount
 * @returns
 */
export function selectBestBabelBox(boxes: BabelBox[], amount: BigNumber): BabelBox | undefined {
  const candidates = boxes
    .filter((box) => hasSufficientLiquidity(box, amount))
    .sort((a, b) => getNanoErgsPerTokenRate(b).comparedTo(getNanoErgsPerTokenRate(a)) ?? 0);

  return candidates[0];
}
