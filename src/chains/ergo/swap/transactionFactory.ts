import type { EIP12UnsignedTransaction } from "@fleet-sdk/common";
import { TransactionBuilder } from "@fleet-sdk/core";
import { useBoxesStore } from "@/stores/boxesStore";
import { useChainStore } from "@/stores/chainStore";
import { useWalletStore } from "@/stores/walletStore";
import {
  safeGetChangeAddress,
  setSelectionAndChangeStrategy
} from "@/chains/ergo/transaction/builder";
import { bestRoute } from "./router";
import type { SwapRequest, SwapVenue } from "./venue";

export class PriceChangedError extends Error {
  constructor() {
    super("The price changed since the quote");
    this.name = "PriceChangedError";
  }
}

/**
 * Quotes again on the venues as they are now, since any of them may have moved since
 * the user saw the quote, and builds the best route if it's still as good: paying at least
 * `limit` for `request.amountIn`, or taking at most `limit` for `request.amountOut`.
 */
export async function createSwapTransaction(
  request: SwapRequest,
  limit: bigint,
  readVenues: () => readonly SwapVenue[]
): Promise<EIP12UnsignedTransaction> {
  const route = bestRoute(request, readVenues());
  const asGood =
    route && (request.amountOut === undefined ? route.amountOut >= limit : route.amountIn <= limit);
  if (!asGood) throw new PriceChangedError();

  const chain = useChainStore();
  const wallet = useWalletStore();
  const recipient = safeGetChangeAddress();

  const builder = new TransactionBuilder(chain.height)
    .from((await useBoxesStore().spendable()).all)
    .extend(route.venue.plugin(route, { recipient, txFee: request.txFee }));

  builder.sendChangeTo(recipient);
  return setSelectionAndChangeStrategy(builder, wallet.type).build().toEIP12Object();
}
