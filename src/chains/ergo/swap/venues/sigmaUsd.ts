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
} from "@/chains/ergo/sigmaUsd/quotes";
import { ergPair, type NoRouteReason, type SwapQuote, type SwapVenue } from "../venue";

const PROTOCOL_FEE = 0.02;
const { stableCoinId, reserveCoinId } = SIGMA_USD_PARAMETERS.tokens;

/** Mints and redeems SigUSD and SigRSV at the bank's current prices. */
export function sigmaUsdVenue(bank: SigmaUSDBank): SwapVenue {
  const venue: SwapVenue = {
    id: "sigmausd",
    kind: "sigmausd",
    name: "SigmaUSD",
    pairs: [
      [ERG_TOKEN_ID, stableCoinId],
      [ERG_TOKEN_ID, reserveCoinId]
    ],
    reserveRatio: {
      current: ratio(bank.reserveRatio),
      min: ratio(SIGMA_USD_PARAMETERS.minReserveRatio),
      max: ratio(SIGMA_USD_PARAMETERS.maxReserveRatio)
    },

    quote(request) {
      const pair = ergPair(request);
      const coin = pair && coinTypeOf(pair.tokenId);
      if (!pair || !coin || !bankAllows(bank, pair.buying ? "buy" : "sell", coin)) return;

      const amountIn =
        request.amountOut === undefined
          ? request.amountIn
          : inputFor(bank, coin, pair.buying, request.amountOut, request.txFee);
      if (amountIn === undefined) return "tooLarge";

      const amountOut = outputFor(bank, coin, pair.buying, amountIn, request.txFee);
      if (typeof amountOut === "string") return amountOut;
      if (request.amountOut !== undefined && amountOut < request.amountOut) return;
      return { ...request, venue, amountIn, amountOut };
    },

    plugin(quote, { recipient, txFee }) {
      const { buying, coin } = coinOf(quote);
      const action = buying
        ? { mint: coin, amount: quote.amountOut }
        : { redeem: coin, amount: quote.amountIn };
      // pays the network fee itself, out of the redeemed ERG when redeeming
      return AgeUSDExchangePlugin(bank, { ...action, recipient, transactionFee: txFee });
    },

    fees(quote) {
      const { buying, coin } = coinOf(quote);
      const coins = buying ? quote.amountOut : quote.amountIn;
      const service = bank.getFeeAmountFor(coins, coin, "implementor", 0n);
      return [
        {
          kind: "protocol",
          share: PROTOCOL_FEE,
          nanoErgs: bank.getFeeAmountFor(coins, coin, "protocol", 0n)
        },
        {
          kind: "service",
          share:
            service > 0n
              ? Number(IMPLEMENTOR_FEE.percentage) / 10 ** Number(IMPLEMENTOR_FEE.precision)
              : 0,
          nanoErgs: service
        }
      ];
    }
  };
  return venue;
}

/** The bank's ratios are in percent. */
function ratio(percent: bigint): number {
  return Number(percent) / 100;
}

/** The coin a quote of this venue's mints or redeems, and which. */
function coinOf(quote: SwapQuote): { buying: boolean; coin: CoinType } {
  const pair = ergPair(quote);
  const coin = pair && coinTypeOf(pair.tokenId);
  if (!coin) throw new Error("Not a SigmaUSD quote");
  return { buying: pair.buying, coin };
}

/** What the bank pays for `amountIn`, its fees and the network fee out. */
function outputFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  buying: boolean,
  amountIn: bigint,
  txFee: bigint
): bigint | NoRouteReason {
  if (buying) {
    const amountOut = mintableFor(bank, coin, amountIn, txFee);
    if (amountOut <= 0n) return "tooSmall";
    return bank.canMint(amountOut, coin) ? amountOut : "tooLarge";
  }

  if (!bank.canRedeem(amountIn, coin)) return "tooLarge";
  const amountOut = ergAmountFor(bank, "redeeming", coin, amountIn, txFee);
  // what's redeemed is paid in a box of its own
  return amountOut < SAFE_MIN_BOX_VALUE ? "tooSmall" : amountOut;
}

/** The least the bank takes to pay at least `amountOut`, its fees and the network fee out. */
function inputFor(
  bank: SigmaUSDBank,
  coin: CoinType,
  buying: boolean,
  amountOut: bigint,
  txFee: bigint
): bigint | undefined {
  if (buying) return ergAmountFor(bank, "minting", coin, amountOut, txFee);

  // redeeming pays whole coins' worth, so search the fewest coins that pay enough
  const pays = (coins: bigint) => ergAmountFor(bank, "redeeming", coin, coins, txFee) >= amountOut;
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
