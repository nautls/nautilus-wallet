import {
  AgeUSDExchangePlugin,
  SIGMA_USD_PARAMETERS,
  type CoinType,
  type SigmaUSDBank
} from "@fleet-sdk/ageusd-plugin";
import { SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import {
  bankAllows,
  coinTypeOf,
  ergAmountFor,
  IMPLEMENTOR_FEE,
  mintableFor
} from "@/dapps/sigma-usd/quotes";
import { ergPair, type NoRouteReason, type SwapVenue } from "./venue";

const PROTOCOL_FEE = 0.02;
const { stableCoinId, reserveCoinId } = SIGMA_USD_PARAMETERS.tokens;

/** Mints and redeems SigUSD and SigRSV at the bank's current prices. */
export function sigmaUsdVenue(bank: SigmaUSDBank): SwapVenue {
  const venue: SwapVenue = {
    id: "sigmausd",
    kind: "sigmausd",
    pairs: [
      [ERG_TOKEN_ID, stableCoinId],
      [ERG_TOKEN_ID, reserveCoinId]
    ],

    quote(request) {
      const pair = ergPair(request);
      const coin = pair && coinTypeOf(pair.tokenId);
      if (!pair || !coin || !bankAllows(bank, pair.buying ? "buy" : "sell", coin)) return;

      const amountIn =
        request.amountOut === undefined
          ? request.amountIn
          : inputFor(bank, coin, pair.buying, request.amountOut);
      if (amountIn === undefined) return "tooLarge";

      const amountOut = outputFor(bank, coin, pair.buying, amountIn, request.txFee);
      if (typeof amountOut === "string") return amountOut;
      if (request.amountOut !== undefined && amountOut < request.amountOut) return;
      return { ...request, venue, amountIn, amountOut };
    },

    plugin(quote, { recipient, txFee }) {
      const buying = quote.fromTokenId === ERG_TOKEN_ID;
      const coin = coinTypeOf(buying ? quote.toTokenId : quote.fromTokenId) as CoinType;
      const action = buying
        ? { mint: coin, amount: quote.amountOut }
        : { redeem: coin, amount: quote.amountIn };
      // pays the network fee itself, out of the redeemed ERG when redeeming
      return AgeUSDExchangePlugin(bank, { ...action, recipient, transactionFee: txFee });
    },

    label: () => ({
      key: "swap.sigmaUsd",
      fees: {
        protocol: PROTOCOL_FEE,
        service: Number(IMPLEMENTOR_FEE.percentage) / 10 ** Number(IMPLEMENTOR_FEE.precision)
      }
    })
  };
  return venue;
}

/** The bank's fees are in the amount, so the network fee is left out to compare with others. */
function outputFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  buying: boolean,
  amountIn: bigint,
  txFee: bigint
): bigint | NoRouteReason {
  if (buying) {
    const amountOut = mintableFor(bank, coin, amountIn, 0n);
    if (amountOut <= 0n) return "tooSmall";
    return bank.canMint(amountOut, coin) ? amountOut : "tooLarge";
  }

  if (!bank.canRedeem(amountIn, coin)) return "tooLarge";
  const amountOut = ergAmountFor(bank, "redeeming", coin, amountIn, 0n);
  // the network fee comes out of the redeemed ERG, into a box of its own
  return amountOut - txFee < SAFE_MIN_BOX_VALUE ? "tooSmall" : amountOut;
}

/** The least the bank takes to pay at least `amountOut`, net of its fees. */
function inputFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  buying: boolean,
  amountOut: bigint
): bigint | undefined {
  if (buying) return ergAmountFor(bank, "minting", coin, amountOut, 0n);

  // redeeming pays whole coins' worth, so search the fewest coins that pay enough
  const pays = (coins: bigint) => ergAmountFor(bank, "redeeming", coin, coins, 0n) >= amountOut;
  let high = 1n;
  while (!pays(high)) {
    high *= 2n;
    if (high > bank.circulatingStableCoins + bank.circulatingReserveCoins) return;
  }

  let low = high / 2n + 1n;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (pays(mid)) high = mid;
    else low = mid + 1n;
  }
  return high;
}
