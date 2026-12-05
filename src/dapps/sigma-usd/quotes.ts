import {
  ActionType,
  AgeUSDBankBox,
  CoinType,
  OracleBox,
  SigmaUSDBank
} from "@fleet-sdk/ageusd-plugin";
import { SIGSRV_INFO, SIGUSD_INFO } from "./metadata";

export const IMPLEMENTOR_FEE = {
  percentage: 22n,
  precision: 4n,
  address: "9g2FAxryPZ98qH6W5E3qyVYj2kyqgUE7HjfA1CdBT25FJWewpav"
};

export function createBank(bankBox: AgeUSDBankBox, oracleBox: OracleBox): SigmaUSDBank {
  return new SigmaUSDBank(bankBox, oracleBox).setImplementorFee(IMPLEMENTOR_FEE);
}

export function coinTypeOf(tokenId: string | undefined): CoinType | undefined {
  if (tokenId === SIGUSD_INFO.tokenId) return "stable";
  if (tokenId === SIGSRV_INFO.tokenId) return "reserve";
}

/** What minting `amount` coins costs, or redeeming them pays, in nanoERG with all fees. */
export function ergAmountFor(
  bank: SigmaUSDBank,
  action: ActionType,
  coin: CoinType,
  amount: bigint,
  txFee: bigint
): bigint {
  return action === "minting"
    ? bank.getMintingCostFor(amount, coin, "total", txFee)
    : bank.getRedeemingAmountFor(amount, coin, "total", txFee);
}

/** The most coins `nanoErgs` can mint, all fees included. */
export function mintableFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  nanoErgs: bigint,
  txFee: bigint
): bigint {
  const p = coin === "stable" ? bank.stableCoinPrice : bank.reserveCoinPrice;

  let low = 0n;
  let high = nanoErgs;
  let mid = 0n;

  while (low <= high) {
    mid = low + (high - low) / 2n;
    const c = bank.getMintingCostFor(mid / p, coin, "total", txFee);

    if (c === nanoErgs || (c < nanoErgs && c + p > nanoErgs)) return mid / p;
    if (c < nanoErgs) low = mid + 1n;
    else high = mid - 1n;
  }

  return mid / p;
}

/** The coins to redeem to get `nanoErgs`, all fees included. */
export function redeemableFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  nanoErgs: bigint,
  txFee: bigint
): bigint {
  const p = coin === "stable" ? bank.stableCoinPrice : bank.reserveCoinPrice;
  const fees = bank.getProtocolFee(nanoErgs) + bank.getImplementorFee(nanoErgs) + txFee;

  return (nanoErgs + fees) / p;
}

/** The protocol's reserve ratio limits, in percent. */
export function bankAllows(bank: SigmaUSDBank, side: "buy" | "sell", coin: CoinType): boolean {
  const rr = Number(bank.reserveRatio);
  if (coin === "stable") return side === "sell" || rr >= 400;
  return side === "sell" ? rr >= 400 : rr <= 800;
}
