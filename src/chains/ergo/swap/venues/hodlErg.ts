import type { NonMandatoryRegisters } from "@fleet-sdk/common";
import { OutputBuilder, SAFE_MIN_BOX_VALUE } from "@fleet-sdk/core";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import {
  burnOf,
  HODLERG_FEE_DENOM,
  HODLERG_TOKEN_ID,
  MIN_PHOENIX_FEE,
  mintableFor,
  mintCost,
  PHOENIX_FEE_TREE,
  type HodlErgBank
} from "@/chains/ergo/dex/hodlErg";
import { IMPLEMENTOR_FEE, implementorFeeOn } from "@/chains/ergo/sigmaUsd/quotes";
import { ergPair, leastPaying, type NoRouteReason, type SwapQuote, type SwapVenue } from "../venue";
import { leastGross } from "./pool";

/** The wallet's fee on the ERG side of the trade: the one SigmaUSD charges. */
const SERVICE_RATE = { share: IMPLEMENTOR_FEE.percentage, of: 10n ** IMPLEMENTOR_FEE.precision };

type Trade = Pick<SwapQuote, "fromTokenId" | "amountIn" | "txFee">;
type Filled = {
  buying: boolean;
  /** The coins minted or burned. */
  coins: bigint;
  /** What the bank's value changes by. */
  bankDelta: bigint;
  bankFee: bigint;
  devFee: bigint;
  service: bigint;
  amountOut: bigint;
};

/** Mints and burns hodlERG at the bank's price, which no trade moves against the trader. */
export function hodlErgVenue(bank: HodlErgBank): SwapVenue {
  const [nft] = bank.box.assets;

  function forward({ fromTokenId, amountIn, txFee }: Trade): Filled | NoRouteReason {
    if (fromTokenId === ERG_TOKEN_ID) {
      const afterNetworkFee = amountIn - txFee;
      if (afterNetworkFee <= 0n) return "tooSmall";
      const service = implementorFeeOn(afterNetworkFee);
      const deposit = afterNetworkFee - service;
      const coins = mintableFor(bank, deposit);
      if (coins <= 0n) return "tooSmall";
      // the bank must keep a coin
      if (coins >= bank.reserve) return "tooLarge";
      return {
        buying: true,
        coins,
        bankDelta: deposit,
        bankFee: 0n,
        devFee: 0n,
        service,
        amountOut: coins
      };
    }

    const { released, bankFee, devFee, proceeds } = burnOf(bank, amountIn);
    if (bank.nanoErgs - released + bankFee < bank.minValue) return "tooLarge";
    if (devFee < MIN_PHOENIX_FEE) return "tooSmall";
    const service = implementorFeeOn(proceeds);
    const amountOut = proceeds - service - txFee;
    // the seller is paid in a box of its own, between the bank and the creators' fee
    if (amountOut < SAFE_MIN_BOX_VALUE) return "tooSmall";

    return {
      buying: false,
      coins: amountIn,
      bankDelta: bankFee - released,
      bankFee,
      devFee,
      service,
      amountOut
    };
  }

  /** The least ERG to pay for `coins`, the network fee in. */
  function inputFor(coins: bigint, txFee: bigint): bigint {
    const deposit = mintCost(bank, coins);
    return leastGross(deposit, SERVICE_RATE, implementorFeeOn) + txFee;
  }

  /** The fewest coins whose burn pays at least `wanted`, or undefined when no burn does. */
  function coinsFor(wanted: bigint, txFee: bigint): bigint | undefined {
    const pays = (coins: bigint) => {
      const trade = forward({ fromTokenId: HODLERG_TOKEN_ID, amountIn: coins, txFee });
      return typeof trade === "object" && trade.amountOut >= wanted;
    };
    return leastPaying(pays, bank.supply - bank.reserve);
  }

  const venue: SwapVenue = {
    id: nft.tokenId,
    kind: "hodlerg",
    name: "hodlERG",
    pairs: [[ERG_TOKEN_ID, HODLERG_TOKEN_ID]],

    quote(request) {
      const pair = ergPair(request);
      if (pair?.tokenId !== HODLERG_TOKEN_ID) return;

      let amountIn = request.amountIn;
      if (request.amountOut !== undefined) {
        amountIn = pair.buying
          ? inputFor(request.amountOut, request.txFee)
          : coinsFor(request.amountOut, request.txFee);
        if (amountIn === undefined) return "tooLarge";
      }
      if (amountIn === undefined) return;

      const trade = forward({ ...request, amountIn });
      if (typeof trade !== "object") return request.amountOut === undefined ? trade : "tooLarge";
      if (request.amountOut !== undefined && trade.amountOut < request.amountOut) return "tooLarge";
      return { ...request, venue, amountIn, amountOut: trade.amountOut };
    },

    plugin(quote, { recipient, txFee }) {
      const trade = forward({ ...quote, txFee });
      if (typeof trade !== "object") throw new Error("The bank can't make this trade");
      const successor = new OutputBuilder(bank.nanoErgs + trade.bankDelta, bank.box.ergoTree)
        .addTokens([
          nft,
          {
            tokenId: HODLERG_TOKEN_ID,
            amount: trade.buying ? bank.reserve - trade.coins : bank.reserve + trade.coins
          }
        ])
        // the contract requires every register kept
        .setAdditionalRegisters(bank.box.additionalRegisters as NonMandatoryRegisters);

      return ({ addInputs, addOutputs, setFee }) => {
        addInputs(bank.box);
        addOutputs(successor, { index: 0 });
        if (trade.buying) {
          addOutputs(
            new OutputBuilder(SAFE_MIN_BOX_VALUE, recipient).addTokens({
              tokenId: HODLERG_TOKEN_ID,
              amount: trade.coins
            })
          );
        } else {
          // the bank requires the creators' fee third
          addOutputs([
            new OutputBuilder(trade.amountOut, recipient),
            new OutputBuilder(trade.devFee, PHOENIX_FEE_TREE)
          ]);
        }
        if (trade.service > 0n)
          addOutputs(new OutputBuilder(trade.service, IMPLEMENTOR_FEE.address));
        setFee(txFee);
      };
    },

    fees(quote) {
      const trade = forward(quote);
      if (typeof trade !== "object") return [];

      const service = {
        kind: "service" as const,
        share: trade.service > 0n ? share(SERVICE_RATE.share, SERVICE_RATE.of) : 0,
        nanoErgs: trade.service
      };
      if (trade.buying) return [service];
      return [
        { kind: "protocol", share: share(bank.bankFeeNum), nanoErgs: trade.bankFee },
        { kind: "creator", share: share(bank.devFeeNum), nanoErgs: trade.devFee },
        service
      ];
    }
  };
  return venue;
}

function share(num: bigint, of = HODLERG_FEE_DENOM): number {
  return Number(num) / Number(of);
}
