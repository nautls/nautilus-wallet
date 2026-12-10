<script setup lang="ts">
import SubpageHeader from "@/components/SubpageHeader.vue";
import { computed, ref, useTemplateRef, watch } from "vue";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  InfoIcon,
  SlidersHorizontalIcon,
  TriangleAlertIcon
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAssetsStore } from "@/stores/assetsStore";
import { useWalletStore } from "@/stores/walletStore";
import ActionFooter from "@/components/ActionFooter.vue";
import { AssetIcon, AssetSwapPair, type SelectableAsset } from "@/components/asset";
import {
  TransactionFeeConfig,
  TransactionSignDialog,
  TxActionButton
} from "@/components/transaction";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { bestRoute, fillLimit, noRouteReason, priceDifference } from "@/chains/ergo/swap/router";
import { createSwapTransaction, PriceChangedError } from "@/chains/ergo/swap/transactionFactory";
import type { NoRouteReason, SwapQuote, SwapRequest } from "@/chains/ergo/swap/venue";
import { SAFE_MAX_CHANGE_TOKEN_LIMIT } from "@/chains/ergo/transaction/builder";
import { BigNumber, bn, dbn, undecimalize } from "@/common/bigNumber";
import { isErg } from "@/common/utils";
import { useFormat } from "@/composables";
import { useNewFeature } from "@/composables/useNewFeature";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import { KNOWN_TOKEN_IDS, uniqueByName, useSwapSources } from "@/composables/useSwapSources";
import { ERG_DECIMALS, ERG_TOKEN_ID, MIN_BOX_VALUE, SAFE_MIN_FEE_VALUE } from "@/constants/ergo";
import { FeeSettings } from "@/types/internal";
import { ERG_INFO, SIGSRV_INFO, SIGUSD_INFO } from "@/chains/ergo/sigmaUsd/metadata";

const _0 = bn(0);
/** Asset inputs and pickers only show positive balances. */
const HIDDEN_BALANCE = bn(-1);
const MIN_BOX_VAL = dbn(MIN_BOX_VALUE, ERG_DECIMALS);
const RECOMMENDED_FEE = dbn(SAFE_MIN_FEE_VALUE * 2, ERG_DECIMALS);
const LARGE_PRICE_DIFFERENCE = 0.05;
const NOTABLE_PRICE_IMPACT = 0.01;
const ERROR_ID = "swap-error";
/** The smallest share a percentage shows with two decimals. */
const MIN_SHOWN_PERCENT = 0.0001;
const QUICK_PICKS = 6;
const SHOWN_DECIMALS = 4;

const wallet = useWalletStore();
const assets = useAssetsStore();
const format = useFormat();
const { t } = useI18n();
const { open: openTransactionSignDialog } = useProgrammaticDialog(TransactionSignDialog);

const { venues, listed, loading } = useSwapSources();

useNewFeature("swap").markSeen();

const fromTokenId = ref(ERG_TOKEN_ID);
const toTokenId = ref<string>();
/** The field typed in last: it sets the swap, and the other shows the quote. */
const lastChanged = ref<"from" | "to">("from");
const fromInput = ref<BigNumber>();
const toInput = ref<BigNumber>();
const txFee = ref<FeeSettings>({ tokenId: ERG_TOKEN_ID, value: RECOMMENDED_FEE });
const adjustFeeTrigger = useTemplateRef("adjust-fee-trigger");
const isFeeBreakdownOpen = ref<string>();

// known tokens' names are reserved, so they're needed whether those tokens are listed or not
assets.loadMetadata([...KNOWN_TOKEN_IDS].filter((id) => !isErg(id)));

const allowedTokens = computed(() => {
  const blocked = new Set(assets.blacklist);
  return new Map([...listed.value].filter(([id]) => !blocked.has(id)));
});

/** Changes only when the allowed tokens do, not at every pool update. */
const allowedKey = computed(() => [...allowedTokens.value.keys()].sort().join());
watch(allowedKey, () => assets.loadMetadata([...allowedTokens.value.keys()]), {
  immediate: true
});

/**
 * Whether every name a known token reserves is loaded. Metadata the relay couldn't find has no
 * name, and leaves the name it should reserve free, so it doesn't count.
 */
const knownNamesLoaded = computed(() =>
  [...KNOWN_TOKEN_IDS].every((id) => KNOWN_METADATA.has(id) || !!assets.metadata.get(id)?.name)
);

/**
 * What can be bought: one token per name, so none can pose as another. Until the known tokens'
 * names are in, only they are offered, as any other could be taking one of those names.
 */
const buyableTokenIds = computed(() => {
  const nameOf = (id: string) => asset(id).metadata?.name;
  const unique = uniqueByName(allowedTokens.value, nameOf);
  return knownNamesLoaded.value ? unique : unique.filter((id) => KNOWN_TOKEN_IDS.has(id));
});

const KNOWN_METADATA = new Map(
  [ERG_INFO, SIGUSD_INFO, SIGSRV_INFO].map((info) => [info.tokenId, info.metadata])
);

function asset(tokenId: string, balance?: BigNumber): SelectableAsset {
  return {
    tokenId,
    metadata: KNOWN_METADATA.get(tokenId) ?? assets.metadata.get(tokenId),
    balance: balance ?? wallet.balance.find((b) => b.tokenId === tokenId)?.balance ?? _0
  };
}

/** Tokens some route can sell: any pool will do, as what selling pays is ERG. */
const sellableTokenIds = computed(
  () =>
    new Set(
      venues.value.flatMap((v) =>
        v.pairs.flatMap((pair) => (pair.includes(ERG_TOKEN_ID) ? pair : []))
      )
    )
);

// any held token with a route is offered for sale, whatever its name or its pool's depth:
// selling it can't be mistaken for buying another, and the quote is what the pool pays
const fromAssets = computed(() =>
  wallet.balance
    .filter((b) => isErg(b.tokenId) || sellableTokenIds.value.has(b.tokenId))
    .map((b) => asset(b.tokenId, b.balance))
);

/**
 * What can be bought, without a balance: the wallet's would read as what can be bought, and a
 * pool's reserves aren't that either, as its price climbs as it drains.
 */
function target(tokenId: string): SelectableAsset {
  return asset(tokenId, HIDDEN_BALANCE);
}

/** Deepest pool first, then by name. */
const toAssets = computed(() => {
  if (!isErg(fromTokenId.value)) return [target(ERG_TOKEN_ID)];

  const depth = (id: string) => listed.value.get(id) ?? 0n;
  return [...buyableTokenIds.value]
    .sort((a, b) => {
      const diff = depth(b) - depth(a);
      if (diff !== 0n) return diff > 0n ? 1 : -1;
      return format.asset.name(asset(a)).localeCompare(format.asset.name(asset(b)));
    })
    .map(target);
});

/** The deepest markets, to pick from at a click until a token is picked. */
const quickPicks = computed(() =>
  isErg(fromTokenId.value) && !toTokenId.value ? toAssets.value.slice(0, QUICK_PICKS) : []
);

const fromAsset = computed({
  get: () => asset(fromTokenId.value),
  set: (value) => {
    if (!value) return;
    fromTokenId.value = value.tokenId;
    if (isErg(value.tokenId) === isErg(toTokenId.value ?? "")) toTokenId.value = undefined;
    if (!isErg(value.tokenId)) toTokenId.value = ERG_TOKEN_ID;
  }
});

const toAsset = computed({
  get: () => (toTokenId.value ? target(toTokenId.value) : undefined),
  set: (value) => (toTokenId.value = value && canBuy(value.tokenId) ? value.tokenId : undefined)
});

function canBuy(tokenId: string): boolean {
  return isErg(tokenId) || buyableTokenIds.value.includes(tokenId);
}

const fromDecimals = computed(() => fromAsset.value.metadata?.decimals ?? 0);
const toDecimals = computed(() => toAsset.value?.metadata?.decimals ?? 0);
const txFeeNanoergs = computed(() => udec(txFee.value.value, ERG_DECIMALS));

/**
 * ERG held back for the change boxes and the box that receives the bought tokens. The network
 * fee is paid out of the amount swapped.
 */
const reservedErgAmount = computed(() => {
  const count = Math.ceil(wallet.balance.length / SAFE_MAX_CHANGE_TOKEN_LIMIT) + 1;
  return MIN_BOX_VAL.times(count);
});

const fromAvailable = computed(() => {
  const balance = fromAsset.value.balance;
  if (!isErg(fromTokenId.value)) return balance;
  return balance.gt(reservedErgAmount.value) ? balance.minus(reservedErgAmount.value) : _0;
});

const request = computed((): SwapRequest | undefined => {
  if (!toTokenId.value) return;
  const pair = {
    fromTokenId: fromTokenId.value,
    toTokenId: toTokenId.value,
    txFee: txFeeNanoergs.value
  };

  if (lastChanged.value === "from") {
    if (!fromInput.value?.gt(0)) return;
    return { ...pair, amountIn: udec(fromInput.value, fromDecimals.value) };
  }

  if (!toInput.value?.gt(0)) return;
  return { ...pair, amountOut: udec(toInput.value, toDecimals.value) };
});

const route = computed((): SwapQuote | undefined => {
  if (loading.value || !request.value) return;
  return bestRoute(request.value, venues.value);
});

const fromAmount = computed({
  get: () =>
    lastChanged.value === "from"
      ? fromInput.value
      : route.value && dbn(route.value.amountIn, fromDecimals.value),
  set: (value) => {
    // the input sends back each amount it's given: only a different one is typed
    if (sameAmount(value, fromAmount.value)) return;
    fromInput.value = value;
    lastChanged.value = "from";
  }
});

const toAmount = computed({
  get: () =>
    lastChanged.value === "to"
      ? toInput.value
      : route.value && dbn(route.value.amountOut, toDecimals.value),
  set: (value) => {
    if (sameAmount(value, toAmount.value)) return;
    toInput.value = value;
    lastChanged.value = "to";
  }
});

function sameAmount(a: BigNumber | undefined, b: BigNumber | undefined): boolean {
  return a === b || (!!a && !!b && a.eq(b));
}

const rate = computed(() => {
  if (!toAmount.value || !fromAmount.value?.gt(0)) return;
  return toAmount.value.div(fromAmount.value);
});

const priceImpact = computed(() => route.value && route.value.venue.priceImpact?.(route.value));

const reserveRatio = computed(() => route.value?.venue.reserveRatio);

const hasRouteDetails = computed(
  () => priceImpact.value !== undefined || reserveRatio.value !== undefined
);

const isHighImpact = computed(() => (priceImpact.value ?? 0) > LARGE_PRICE_DIFFERENCE);

const priceImpactTone = computed(() =>
  isHighImpact.value
    ? "text-destructive"
    : (priceImpact.value ?? 0) > NOTABLE_PRICE_IMPACT
      ? "text-warning-text"
      : undefined
);

/** The bank's limits sit at a third and two thirds of the meter, whatever their values. */
const reserveRatioMeter = computed(() => {
  const ratio = reserveRatio.value;
  if (!ratio) return;
  const scale = ratio.min + ratio.max;
  const share = (value: number) => `${Math.min(value / scale, 1) * 100}%`;
  return {
    fill: share(ratio.current),
    min: share(ratio.min),
    max: share(ratio.max),
    inRange: ratio.current >= ratio.min && ratio.current <= ratio.max
  };
});

/** What a costly trade is warned by: unlike the price impact, the venue's fees are in. */
const difference = computed(() => route.value && priceDifference(route.value));

const isLargeDifference = computed(() => (difference.value ?? 0) > LARGE_PRICE_DIFFERENCE);

const priceImpactLabel = computed(() => {
  const impact = priceImpact.value ?? 0;
  return impact > 0 && impact < MIN_SHOWN_PERCENT
    ? `< ${format.number.percent(MIN_SHOWN_PERCENT)}`
    : format.number.percent(impact);
});

/** What each of the venue's fees costs, in ERG. The network fee is set apart. */
const fees = computed(() =>
  route.value
    ? route.value.venue
        .fees(route.value)
        .map((fee) => ({ ...fee, amount: dbn(fee.nanoErgs, ERG_DECIMALS) }))
    : []
);

const totalFee = computed(() =>
  fees.value.reduce((sum, fee) => sum.plus(fee.amount), bn(txFee.value.value))
);

const error = computed(() => {
  if (fromAmount.value && fromAvailable.value && fromAmount.value.gt(fromAvailable.value)) {
    const max = amountLabel(fromAvailable.value, fromAsset.value, BigNumber.ROUND_DOWN);
    return { field: "from" as const, message: t("swap.maxPay", { max }) };
  }
  if (request.value && !loading.value && !route.value) {
    const reason = noRouteReason(request.value, venues.value);
    return { field: lastChanged.value, message: noRouteMessage(request.value, reason) };
  }
  return undefined;
});

/** Tells the amount some route takes, on the side typed in, when one can be found. */
function noRouteMessage(req: SwapRequest, reason: NoRouteReason | undefined): string {
  if (!reason) return t("swap.noRoute");

  const orFee = reason === "tooSmall" && txFee.value.value.gt(RECOMMENDED_FEE);
  const limit = fillLimit(req, venues.value, reason);
  if (limit === undefined) {
    if (reason === "tooLarge") return t("swap.amountTooLarge");
    return orFee ? t("swap.amountTooSmallForFee") : t("swap.amountTooSmall");
  }

  const paying = lastChanged.value === "from";
  const amount = dbn(limit, paying ? fromDecimals.value : toDecimals.value);
  if (reason === "tooLarge") {
    const max = amountLabel(amount, paying ? fromAsset.value : toAsset.value, BigNumber.ROUND_DOWN);
    return paying ? t("swap.maxPay", { max }) : t("swap.maxReceive", { max });
  }

  const min = amountLabel(amount, paying ? fromAsset.value : toAsset.value, BigNumber.ROUND_UP);
  if (paying) return orFee ? t("swap.minPayOrFee", { min }) : t("swap.minPay", { min });
  return orFee ? t("swap.minReceiveOrFee", { min }) : t("swap.minReceive", { min });
}

// flipping buys what was sold, so it must pass the same check as picking it to buy
const canFlip = computed(
  () => !!toTokenId.value && asset(toTokenId.value).balance.gt(0) && canBuy(fromTokenId.value)
);

/** Swaps the assets, each typed amount staying with its asset. */
function flip() {
  if (!toTokenId.value) return;
  const from = fromTokenId.value;
  fromTokenId.value = toTokenId.value;
  toTokenId.value = from;

  if (lastChanged.value === "from") {
    toInput.value = fromInput.value;
    lastChanged.value = "to";
  } else {
    fromInput.value = toInput.value;
    lastChanged.value = "from";
  }
}

const submitLabel = computed(() => {
  if (!toTokenId.value) return t("swap.selectToken");
  if (!request.value) return t("swap.enterAmount");
  if (isLargeDifference.value && !error.value) return t("swap.swapAnyway");
  return t("common.swap");
});

function swap() {
  const req = request.value;
  const quoted = route.value;
  if (!req || !quoted) return;
  // what the user saw: the least paid for what's sold, or the most taken for what's bought
  const limit = req.amountOut === undefined ? quoted.amountOut : quoted.amountIn;

  openTransactionSignDialog({
    transactionBuilder: async () => {
      try {
        return await createSwapTransaction(req, limit, () => venues.value);
      } catch (e) {
        if (e instanceof PriceChangedError) throw new Error(t("swap.priceChanged"), { cause: e });
        throw e;
      }
    },
    onSuccess: () => {
      fromInput.value = undefined;
      toInput.value = undefined;
      lastChanged.value = "from";
    }
  });
}

/**
 * The amount with its asset, rounded the way that keeps it within the limit it tells: to a few
 * decimals, or to two significant digits when that would hide it.
 */
function amountLabel(
  amount: BigNumber,
  asset: SelectableAsset | undefined,
  rounding: BigNumber.RoundingMode
): string {
  const leadingZeros = amount.lt(1) ? -(amount.e ?? 0) - 1 : 0;
  const shown = amount.decimalPlaces(Math.max(SHOWN_DECIMALS, leadingZeros + 2), rounding);
  return `${format.number.decimal(shown, undefined, Infinity)} ${format.asset.name(asset)}`;
}

function udec(amount: BigNumber, decimals: number): bigint {
  return BigInt(undecimalize(amount, decimals).toFixed(0, 1));
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <SubpageHeader :title="t('header.nav.swap')" />
    <div class="flex min-h-0 grow flex-col gap-4 overflow-y-auto p-4">
      <AssetSwapPair
        v-model:from-amount="fromAmount"
        v-model:from-asset="fromAsset"
        v-model:to-amount="toAmount"
        v-model:to-asset="toAsset"
        id-prefix="swap"
        :from-assets="fromAssets"
        :to-assets="toAssets"
        :from-reserved-amount="isErg(fromTokenId) ? reservedErgAmount : undefined"
        :can-flip="canFlip"
        :loading="loading"
        :invalid-field="error?.field"
        :error-id="ERROR_ID"
        @flip="flip"
      />

      <!-- kept without a route, so a network fee that blocks every route can be lowered -->
      <div v-if="request && !loading" data-swap-summary class="-mt-1 flex flex-col gap-2 text-xs">
        <p v-if="rate" class="flex min-w-0 items-center justify-between gap-4 px-2 tabular-nums">
          <span data-swap-rate class="truncate">
            {{
              format.number.namedCurrency(1, format.asset.name(fromAsset)) +
              " = " +
              format.number.namedCurrency(rate, format.asset.name(toAsset), Math.min(toDecimals, 4))
            }}
          </span>
          <template v-if="route">
            <Popover v-if="hasRouteDetails">
              <PopoverTrigger
                data-swap-route
                :data-route-kind="route.venue.kind"
                class="text-muted-foreground hover:text-foreground aria-expanded:text-foreground decoration-muted-foreground/50 cursor-pointer whitespace-nowrap underline decoration-dotted underline-offset-3"
              >
                {{ t("swap.via", { venue: route.venue.name }) }}
              </PopoverTrigger>
              <PopoverContent
                data-swap-route-details
                side="bottom"
                align="end"
                :collision-padding="16"
                class="w-64 p-0 text-xs"
              >
                <dl class="flex flex-col gap-4 p-3">
                  <div v-if="priceImpact !== undefined" class="flex flex-col gap-1">
                    <dt class="text-muted-foreground">{{ t("swap.priceImpact") }}</dt>
                    <dd
                      data-swap-price-impact
                      class="text-lg leading-6 font-semibold tabular-nums"
                      :class="priceImpactTone"
                    >
                      {{ priceImpactLabel }}
                    </dd>
                    <dd class="text-muted-foreground text-pretty">
                      {{ t("swap.priceImpactDesc") }}
                    </dd>
                  </div>
                  <div v-if="reserveRatio && reserveRatioMeter" class="flex flex-col gap-1">
                    <dt class="text-muted-foreground">{{ t("swap.reserveRatio") }}</dt>
                    <dd
                      data-swap-reserve-ratio
                      class="text-lg leading-6 font-semibold tabular-nums"
                      :class="{ 'text-warning-text': !reserveRatioMeter.inRange }"
                    >
                      {{ format.number.percent(reserveRatio.current) }}
                    </dd>
                    <dd aria-hidden="true" class="relative mt-1.5 mb-5">
                      <div class="bg-muted h-1.5 overflow-hidden rounded-full">
                        <div
                          class="h-full rounded-full"
                          :class="reserveRatioMeter.inRange ? 'bg-success' : 'bg-warning'"
                          :style="{ width: reserveRatioMeter.fill }"
                        />
                      </div>
                      <div
                        v-for="limit in [reserveRatioMeter.min, reserveRatioMeter.max]"
                        :key="limit"
                        class="bg-foreground/40 absolute -top-0.5 h-2.5 w-px"
                        :style="{ left: limit }"
                      />
                      <div
                        v-for="[limit, value] in [
                          [reserveRatioMeter.min, reserveRatio.min],
                          [reserveRatioMeter.max, reserveRatio.max]
                        ] as const"
                        :key="limit"
                        class="text-muted-foreground absolute top-3 -translate-x-1/2 text-[10px] tabular-nums"
                        :style="{ left: limit }"
                      >
                        {{ format.number.percent(value) }}
                      </div>
                    </dd>
                    <dd class="text-muted-foreground text-pretty">
                      {{
                        t("swap.reserveRatioDesc", {
                          min: format.number.percent(reserveRatio.min),
                          max: format.number.percent(reserveRatio.max)
                        })
                      }}
                    </dd>
                  </div>
                </dl>
              </PopoverContent>
            </Popover>
            <span
              v-else
              data-swap-route
              :data-route-kind="route.venue.kind"
              class="text-muted-foreground whitespace-nowrap"
            >
              {{ t("swap.via", { venue: route.venue.name }) }}
            </span>
          </template>
        </p>

        <TooltipProvider :delay-duration="100">
          <Accordion v-model="isFeeBreakdownOpen" type="single" collapsible>
            <AccordionItem value="opened" class="border-none">
              <AccordionTrigger
                data-swap-fees
                class="group hover:bg-accent/60 -my-1 items-center gap-1 rounded-md px-2 py-1 text-xs font-normal tabular-nums hover:no-underline"
              >
                <span class="text-muted-foreground group-hover:text-foreground">
                  {{ t("swap.totalFees") }}
                </span>
                <ChevronDownIcon
                  class="text-muted-foreground size-3.5 transition-transform duration-200 group-data-[state=open]:rotate-180"
                  aria-hidden="true"
                />
                <span data-swap-total-fee class="ml-auto">
                  {{ format.number.namedCurrency(totalFee, "ERG", 4) }}
                </span>
                <!-- the chevron sits by the label, so the total lines up with the values above -->
                <template #icon><span hidden /></template>
              </AccordionTrigger>
              <AccordionContent
                class="border-border text-muted-foreground mt-1.5 ml-3 flex flex-col gap-1 border-l py-0.5 pr-2 pl-3 text-xs tabular-nums"
              >
                <div
                  v-for="fee in fees"
                  :key="fee.kind"
                  :data-swap-fee="fee.kind"
                  class="flex h-5 items-center justify-between gap-4"
                >
                  <div class="flex items-center gap-1">
                    {{ t(`swap.fees.${fee.kind}`) }}
                    <span class="text-muted-foreground/70">{{
                      format.number.percent(fee.share)
                    }}</span>
                    <Tooltip>
                      <TooltipTrigger
                        :data-swap-fee-info="fee.kind"
                        class="hover:text-foreground cursor-default"
                      >
                        <InfoIcon class="size-3.5" />
                      </TooltipTrigger>
                      <TooltipContent :collision-padding="16" class="max-w-60 text-pretty">
                        {{ t(`swap.fees.${fee.kind}Desc`) }}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <div>{{ format.number.namedCurrency(fee.amount, "ERG") }}</div>
                </div>
                <div data-swap-network-fee class="flex h-5 items-center justify-between gap-4">
                  <div class="flex items-center gap-1">
                    {{ t("transaction.sign.networkFee") }}
                    <Popover>
                      <Tooltip>
                        <TooltipTrigger as-child>
                          <PopoverTrigger
                            ref="adjust-fee-trigger"
                            data-swap-adjust-fee
                            :aria-label="t('transaction.send.adjustFee')"
                            class="hover:text-foreground aria-expanded:text-foreground cursor-pointer"
                          >
                            <SlidersHorizontalIcon class="size-3.5" />
                          </PopoverTrigger>
                        </TooltipTrigger>
                        <TooltipContent :collision-padding="16">
                          {{ t("transaction.send.adjustFee") }}
                        </TooltipContent>
                      </Tooltip>
                      <!-- nested in the tooltip, the trigger anchors the tooltip instead of the popover -->
                      <PopoverContent
                        side="top"
                        align="start"
                        :reference="adjustFeeTrigger?.$el"
                        :collision-padding="16"
                        class="p-0"
                      >
                        <TransactionFeeConfig
                          v-model="txFee"
                          erg-only
                          expanded
                          :max-multiplier="1000"
                          class="p-4"
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                  <div>{{ format.number.namedCurrency(txFee.value, "ERG") }}</div>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </TooltipProvider>
      </div>

      <div v-if="quickPicks.length" class="flex flex-col gap-2">
        <div id="swap-quick-picks" class="text-muted-foreground px-2 text-xs">
          {{ t("swap.popular") }}
        </div>
        <div role="group" aria-labelledby="swap-quick-picks" class="flex flex-wrap gap-2">
          <Button
            v-for="pick in quickPicks"
            :key="pick.tokenId"
            data-swap-quick-pick
            variant="outline"
            size="sm"
            class="rounded-full px-2.5"
            @click="toAsset = pick"
          >
            <AssetIcon class="size-4" :token-id="pick.tokenId" :type="pick.metadata?.type" />
            {{ format.asset.name(pick) }}
          </Button>
        </div>
      </div>
    </div>

    <ActionFooter>
      <p
        v-if="error"
        :id="ERROR_ID"
        role="alert"
        data-form-error
        class="text-destructive flex items-start gap-1.5 text-xs leading-4"
      >
        <CircleAlertIcon class="size-3.5 shrink-0 translate-y-px" aria-hidden="true" />
        {{ error.message }}
      </p>
      <p
        v-else-if="isLargeDifference"
        data-swap-impact-warning
        class="text-warning-text flex items-start gap-1.5 text-xs leading-4"
      >
        <TriangleAlertIcon class="size-3.5 shrink-0 translate-y-px" aria-hidden="true" />
        {{ t("swap.largePriceDifference", { percent: format.number.percent(difference ?? 0) }) }}
      </p>
      <TxActionButton
        id="swap-submit"
        :disabled="!route || !!error"
        :variant="isLargeDifference && !error ? 'destructive' : undefined"
        @click="swap"
      >
        {{ submitLabel }}
      </TxActionButton>
    </ActionFooter>
  </div>
</template>
