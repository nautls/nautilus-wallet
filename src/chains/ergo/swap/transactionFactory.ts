import { AgeUSDExchangePlugin } from "@fleet-sdk/ageusd-plugin";
import type { EIP12UnsignedTransaction } from "@fleet-sdk/common";
import { TransactionBuilder } from "@fleet-sdk/core";
import { useBoxesStore } from "@/stores/boxesStore";
import { useChainStore } from "@/stores/chainStore";
import { useWalletStore } from "@/stores/walletStore";
import {
  safeGetChangeAddress,
  setSelectionAndChangeStrategy
} from "@/chains/ergo/transaction/builder";
import { ErgoDexSwapPlugin } from "./ergoDex";
import { bestRoute, type SwapRequest, type SwapSources } from "./router";

export class PriceChangedError extends Error {
  constructor() {
    super("The price changed since the quote");
    this.name = "PriceChangedError";
  }
}

/**
 * Quotes again on the sources as they are now, since a pool or the bank may have moved since
 * the user saw the quote, and builds the best route if it's still as good: paying at least
 * `limit` for `request.amountIn`, or taking at most `limit` for `request.amountOut`.
 */
export async function createSwapTransaction(
  request: SwapRequest,
  limit: bigint,
  readSources: () => SwapSources
): Promise<EIP12UnsignedTransaction> {
  const route = bestRoute(request, readSources());
  const asGood =
    route && (request.amountOut === undefined ? route.amountOut >= limit : route.amountIn <= limit);
  if (!asGood) throw new PriceChangedError();

  const chain = useChainStore();
  const wallet = useWalletStore();
  const recipient = safeGetChangeAddress();
  const { direction, amountIn, amountOut } = route;

  const builder = new TransactionBuilder(chain.height).from(
    (await useBoxesStore().spendable()).all
  );

  if (route.kind === "ergodex") {
    builder
      .extend(ErgoDexSwapPlugin(route.pool, { direction, amountIn, amountOut, recipient }))
      .payFee(request.txFee);
  } else {
    const action =
      direction === "ergToToken"
        ? { mint: route.coin, amount: amountOut }
        : { redeem: route.coin, amount: amountIn };
    builder.extend(
      AgeUSDExchangePlugin(route.bank, { ...action, recipient, transactionFee: request.txFee })
    );
  }

  builder.sendChangeTo(recipient);
  return setSelectionAndChangeStrategy(builder, wallet.type).build().toEIP12Object();
}
