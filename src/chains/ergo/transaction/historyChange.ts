import type { BigNumber } from "@/common/bigNumber";
import { isErg } from "@/common/utils";

/** ERG at or under this is left out beside tokens going the same way, as it carries their boxes. */
const INCIDENTAL_ERG = 0.05;

/** ERG at or under this isn't a side of a swap, as it may only pay a dApp's fee. */
const MAX_FEE_ERG = 0.01;

export type ChangeKind = "received" | "sent" | "swapped" | "mixed" | "noChange";

export type AssetChange = {
  tokenId: string;
  /** Signed, in whole units. */
  amount: BigNumber;
  /** Absolute, in ERG; zero without a rate. */
  value: BigNumber;
};

export type ChangeSummary<T extends AssetChange> = {
  kind: ChangeKind;
  /** The change that stands for the tx: the most valuable one, received over sent. */
  main?: T;
  /** The other changes, most valuable first, without incidental ERG. */
  others: T[];
};

/**
 * Sums up a tx's changes to the wallet, leaving out ERG that only comes along with tokens.
 * `fee` is what the tx pays the miners, in ERG.
 */
export function summarizeChanges<T extends AssetChange>(
  changes: readonly T[],
  fee: BigNumber
): ChangeSummary<T> {
  const tokens = changes.filter((x) => !isErg(x.tokenId));
  const relevant = changes
    .filter((x) => !isErg(x.tokenId) || !isIncidental(x.amount, tokens, fee))
    .sort((a, b) => b.value.comparedTo(a.value) ?? 0);

  const received = relevant.filter((x) => x.amount.isPositive());
  const sent = relevant.filter((x) => x.amount.isNegative());
  const main = received[0] ?? sent[0];
  const others = relevant.filter((x) => x !== main);

  if (!main) return { kind: "noChange", others };
  if (sent.length === 0) return { kind: "received", main, others };
  if (received.length === 0) return { kind: "sent", main, others };
  return { kind: isSwap(relevant) ? "swapped" : "mixed", main, others };
}

/** Whether assets both left and entered the wallet, not counting ERG that may be a fee. */
function isSwap(changes: readonly AssetChange[]): boolean {
  const traded = changes.filter((x) => !isErg(x.tokenId) || x.amount.abs().gt(MAX_FEE_ERG));
  return traded.some((x) => x.amount.isPositive()) && traded.some((x) => x.amount.isNegative());
}

function isIncidental(erg: BigNumber, tokens: readonly AssetChange[], fee: BigNumber): boolean {
  if (tokens.length === 0) return false;
  if (tokens.some((x) => x.amount.isNegative() === erg.isNegative())) {
    return erg.abs().lte(INCIDENTAL_ERG);
  }
  // the only asset going its way: anything past the fee was traded for the tokens
  return erg.isNegative() && erg.abs().lte(fee);
}
