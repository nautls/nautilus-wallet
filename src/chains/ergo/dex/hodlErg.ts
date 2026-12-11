import type { Amount, Box } from "@fleet-sdk/common";
import { BOX_VALUE_PER_BYTE, OutputBuilder } from "@fleet-sdk/core";
import { register } from "./pools";

/** The Phoenix hodlERG3 bank: its singleton, the coin it mints, and its whole tree. */
export const HODLERG_BANK_NFT = "6e9c85c4be018b1308ddf034baf1406490e2a9dd406c01591bd6df41e98b6057";
export const HODLERG_TOKEN_ID = "cbd75cfe1a4f37f9a22eaee516300e36ea82017073036f07a09c1d2e10277cda";
export const HODLERG_BANK_TREE =
  "100a040204000402040004000502050005d00f04040e2002a195c991b685f1bbf6c84cb192f698ecccc3c707b7293c21d27655ade8d56ed812d601db6308a7d602b27201730000d6038c720202d604b2a5730100d605db63087204d606b27205730200d6078c720602d6089972037207d609c17204d60a7ec1a706d60be4c6a70505d60c7e720b06d60de4c6a70405d60e9d9c720a720c7e99720d720306d60fe4c6a70605d610e4c6a70705d611e4c6a70805d61296830401927209720f93c27204c2a79683030193b27205730300b27201730400938c7206018c72020192720773059683050193e4c672040405720d93e4c672040505720b93e4c672040605720f93e4c672040705721093e4c6720408057211959172087306d1968302017212927e7209069a720a9d9c7e720806720e720cd803d6139d9c7e997207720306720e720cd6147307d615b2a5730800d1968303017212937e7209069a99720a72139d9c72137e7211067e72140696830201937ec17215069d9c72137e7210067e72140693cbc272157309";

/** Holds the developers' share of each burn; the bank checks it by the hash of this tree. */
export const PHOENIX_FEE_TREE =
  "101705000400040a053205c80108cd0329bd895314c80845841b988371bed38942748983eec1da61358b5fa848f8d1a3040208cd036cfe5ecd80b5ccc6b130aed8f526705b48f770e87f7c9bd6fb393fcdadb7ace4040408cd03fe709b7fb79ad097c234e42d2218ba6873239e5cb177b91e1524712ddc26e883040608cd03e8196967038a183915bd79c249385904a9264cf81183099d80254e6c0166d3a6040808cd02d3f408925bfaec210be688bd0893de168130370386be4bb48d2f5f08c51a098e0580ade204051e05c801051405c8010580897a0e20e540cceffd3b8dd0f401193576cc413467039695969427df94454193dddfb375040c0402d80fd601b0ada5d9010163c172017300d90101599a8c7201018c720102d602b2a5730100d603b2a5730200d604c17203d6059972017204d6069d9c730372057304d6077305d608b2a5730600d6097307d60ab2a5730800d60b7309d60cb2a5730a00d60d730bd60eb2a5730c00d60f730dea02d196830401927201730e96830501ed93c17202720693c27202d07207ed93c17208720693c27208d07209ed93c1720a720693c2720ad0720bed93c1720c9d9c730f7205731093c2720cd0720ded93c1720e9d9c73117205731293c2720ed0720f96830201927204731393cbc27203731493b1a5731598731683050872077209720b720d720f";

/** The bank's fees are over this. */
export const HODLERG_FEE_DENOM = 1000n;

/** The least a box of the fee tree may hold, sized as if its value and height were the largest. */
export const MIN_PHOENIX_FEE = (() => {
  const box = new OutputBuilder(2n ** 62n, PHOENIX_FEE_TREE).setCreationHeight(2 ** 30);
  return BigInt(box.estimateSize()) * BOX_VALUE_PER_BYTE;
})();

export type HodlErgBank = {
  box: Box<Amount>;
  nanoErgs: bigint;
  /** The coins the bank holds: those not in circulation. */
  reserve: bigint;
  supply: bigint;
  precision: bigint;
  /** Of one coin, scaled by the precision and rounded down, as the contract prices it. */
  price: bigint;
  minValue: bigint;
  /** Out of `HODLERG_FEE_DENOM`, both on what a burn releases. The bank fee stays in the bank. */
  bankFeeNum: bigint;
  devFeeNum: bigint;
};

export function parseHodlErgBank(box: Box<Amount>): HodlErgBank | undefined {
  if (box.ergoTree !== HODLERG_BANK_TREE || box.assets.length !== 2) return;
  const [nft, coin] = box.assets;
  if (nft.tokenId !== HODLERG_BANK_NFT || coin.tokenId !== HODLERG_TOKEN_ID) return;

  const regs = box.additionalRegisters;
  const supply = register<bigint>(regs.R4, "SLong");
  const precision = register<bigint>(regs.R5, "SLong");
  const minValue = register<bigint>(regs.R6, "SLong");
  // the bank contract reads R7 as the dev fee and R8 as the bank fee, unlike the proxy's docs
  const devFeeNum = register<bigint>(regs.R7, "SLong");
  const bankFeeNum = register<bigint>(regs.R8, "SLong");
  if (
    supply === undefined ||
    precision === undefined ||
    minValue === undefined ||
    devFeeNum === undefined ||
    bankFeeNum === undefined
  ) {
    return;
  }

  const reserve = BigInt(coin.amount);
  const nanoErgs = BigInt(box.value);
  if (precision <= 0n || reserve >= supply || devFeeNum < 0n || bankFeeNum < 0n) return;
  if (devFeeNum + bankFeeNum >= HODLERG_FEE_DENOM) return;

  return {
    box,
    nanoErgs,
    reserve,
    supply,
    precision,
    price: (nanoErgs * precision) / (supply - reserve),
    minValue,
    bankFeeNum,
    devFeeNum
  };
}

/** What the bank takes to mint `coins`: no fee, at its price, rounded down. */
export function mintCost(bank: HodlErgBank, coins: bigint): bigint {
  return (coins * bank.price) / bank.precision;
}

/** The most coins `nanoErgs` mints: the largest whose cost, rounded down, is no more. */
export function mintableFor(bank: HodlErgBank, nanoErgs: bigint): bigint {
  return ((nanoErgs + 1n) * bank.precision - 1n) / bank.price;
}

/** What burning `coins` takes out of the bank, and the fees taken out of that. */
export function burnOf(bank: HodlErgBank, coins: bigint) {
  const released = (coins * bank.price) / bank.precision;
  const bankFee = (released * bank.bankFeeNum) / HODLERG_FEE_DENOM;
  const devFee = (released * bank.devFeeNum) / HODLERG_FEE_DENOM;
  return { released, bankFee, devFee, proceeds: released - bankFee - devFee };
}
