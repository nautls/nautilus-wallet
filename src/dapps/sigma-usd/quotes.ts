import {
  ActionType,
  AgeUSDBankBox,
  CoinType,
  OracleBox,
  SigmaUSDBank
} from "@fleet-sdk/ageusd-plugin";
import { SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { SERVICE_FEE_ADDRESS } from "@/constants/ergo";
import { SIGSRV_INFO, SIGUSD_INFO } from "./metadata";

export const IMPLEMENTOR_FEE = { percentage: 22n, precision: 4n, address: SERVICE_FEE_ADDRESS };

/** The service fee on `nanoErgs`, waived when it couldn't fill a box of its own. */
export function implementorFeeOn(nanoErgs: bigint): bigint {
  const { percentage, precision } = IMPLEMENTOR_FEE;
  const fee = (nanoErgs * percentage) / 10n ** precision;
  return fee < SAFE_MIN_BOX_VALUE ? 0n : fee;
}

export function createBank(bankBox: AgeUSDBankBox, oracleBox: OracleBox): SigmaUSDBank {
  return new SigmaUSDBank(bankBox, oracleBox).setImplementorFee({
    address: IMPLEMENTOR_FEE.address,
    callback: implementorFeeOn
  });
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
  const affordable = (coins: bigint) =>
    bank.getMintingCostFor(coins, coin, "total", txFee) <= nanoErgs;

  // cost(low) fits the budget and cost(high) doesn't
  let low = 0n;
  let high = 1n;
  while (affordable(high)) {
    low = high;
    high *= 2n;
  }

  while (high - low > 1n) {
    const mid = (low + high) / 2n;
    if (affordable(mid)) low = mid;
    else high = mid;
  }

  return low;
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
