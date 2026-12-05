<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from "vue";
import {
  ArrowDownIcon,
  ArrowDownUpIcon,
  CircleAlertIcon,
  SlidersHorizontalIcon
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAssetsStore } from "@/stores/assetsStore";
import { useWalletStore } from "@/stores/walletStore";
import ActionFooter from "@/components/ActionFooter.vue";
import { AssetInputSelect, type SelectableAsset } from "@/components/asset";
import {
  TransactionFeeConfig,
  TransactionSignDialog,
  TxActionButton
} from "@/components/transaction";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { bestRoute, type SwapRequest, type SwapRoute } from "@/chains/ergo/swap/router";
import { createSwapTransaction, PriceChangedError } from "@/chains/ergo/swap/transactionFactory";
import { SAFE_MAX_CHANGE_TOKEN_LIMIT } from "@/chains/ergo/transaction/builder";
import { type BigNumber, bn, dbn, undecimalize } from "@/common/bigNumber";
import { isErg } from "@/common/utils";
import { useFormat } from "@/composables";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import { KNOWN_TOKEN_IDS, uniqueByName, useSwapSources } from "@/composables/useSwapSources";
import { ERG_DECIMALS, ERG_TOKEN_ID, MIN_BOX_VALUE, SAFE_MIN_FEE_VALUE } from "@/constants/ergo";
import { FeeSettings } from "@/types/internal";
import { ERG_INFO, SIGSRV_INFO, SIGUSD_INFO } from "@/dapps/sigma-usd/metadata";

const _0 = bn(0);
/** Asset inputs and pickers only show positive balances. */
const HIDDEN_BALANCE = bn(-1);
const MIN_BOX_VAL = dbn(MIN_BOX_VALUE, ERG_DECIMALS);
const RECOMMENDED_FEE = dbn(SAFE_MIN_FEE_VALUE * 2, ERG_DECIMALS);
const HIGH_PRICE_IMPACT = 0.05;
const ERROR_ID = "swap-error";

const wallet = useWalletStore();
const assets = useAssetsStore();
const format = useFormat();
const { t } = useI18n();
const { open: openTransactionSignDialog } = useProgrammaticDialog(TransactionSignDialog);

const { pools, bank, listed, loading } = useSwapSources();

const fromTokenId = ref(ERG_TOKEN_ID);
const toTokenId = ref<string>();
const fromAmount = ref<BigNumber>();
const txFee = ref<FeeSettings>({ tokenId: ERG_TOKEN_ID, value: RECOMMENDED_FEE });
const adjustFeeTrigger = useTemplateRef("adjust-fee-trigger");

// known tokens' names are reserved, so they're needed whether those tokens are listed or not
assets.loadMetadata([...KNOWN_TOKEN_IDS].filter((id) => !isErg(id)));

/** Changes only when the listed tokens do, not at every pool update. */
const listedKey = computed(() => [...listed.value.keys()].sort().join());
watch(
  listedKey,
  () => {
    const blocked = new Set(assets.blacklist);
    assets.loadMetadata([...listed.value.keys()].filter((id) => !blocked.has(id)));
  },
  { immediate: true }
);

const allowedTokens = computed(() => {
  const blocked = new Set(assets.blacklist);
  return new Map([...listed.value].filter(([id]) => !blocked.has(id)));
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

function asset(tokenId: string): SelectableAsset {
  return {
    tokenId,
    metadata: KNOWN_METADATA.get(tokenId) ?? assets.metadata.get(tokenId),
    balance: wallet.balance.find((b) => b.tokenId === tokenId)?.balance ?? _0
  };
}

// a held token is offered for sale whatever its name: selling it can't be mistaken for buying
// another
const fromAssets = computed(() => [
  asset(ERG_TOKEN_ID),
  ...[...allowedTokens.value.keys()]
    .map(asset)
    .filter((a) => a.balance.gt(0))
    .sort((a, b) => b.balance.comparedTo(a.balance) ?? 0)
]);

/**
 * What can be bought, without a balance: the wallet's would read as what can be bought, and a
 * pool's reserves aren't that either, as its price climbs as it drains.
 */
function target(tokenId: string): SelectableAsset {
  return { ...asset(tokenId), balance: HIDDEN_BALANCE };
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

/** ERG held back for the change boxes and the box that receives the bought tokens. */
const reservedErgAmount = computed(() => {
  const count = Math.ceil(wallet.balance.length / SAFE_MAX_CHANGE_TOKEN_LIMIT) + 1;
  return MIN_BOX_VAL.times(count).plus(txFee.value.value);
});

const fromAvailable = computed(() => {
  const balance = fromAsset.value.balance;
  if (!isErg(fromTokenId.value)) return balance;
  return balance.gt(reservedErgAmount.value) ? balance.minus(reservedErgAmount.value) : _0;
});

const request = computed((): SwapRequest | undefined => {
  if (!toTokenId.value || !fromAmount.value?.gt(0)) return;
  return {
    fromTokenId: fromTokenId.value,
    toTokenId: toTokenId.value,
    amountIn: udec(fromAmount.value, fromDecimals.value),
    txFee: txFeeNanoergs.value
  };
});

const route = computed((): SwapRoute | undefined => {
  if (loading.value || !request.value) return;
  return bestRoute(request.value, { pools: pools.value, bank: bank.value });
});

const toAmount = computed(() =>
  route.value ? dbn(route.value.amountOut, toDecimals.value) : undefined
);

const rate = computed(() => {
  if (!toAmount.value || !fromAmount.value?.gt(0)) return;
  return toAmount.value.div(fromAmount.value);
});

/** How much less than the pool's current price the trade gets, its fee aside. */
const priceImpact = computed(() => {
  const r = route.value;
  if (r?.kind !== "ergodex") return;

  const toErg = r.direction === "tokenToErg";
  const reserveIn = toErg ? r.pool.tokenAmount : r.pool.nanoErgs;
  const reserveOut = toErg ? r.pool.nanoErgs : r.pool.tokenAmount;
  const spot = bn(r.amountIn.toString())
    .times(reserveOut.toString())
    .div(reserveIn.toString())
    .times(r.pool.feeNum.toString())
    .div(1000);
  return spot.isZero() ? undefined : 1 - bn(r.amountOut.toString()).div(spot).toNumber();
});

const routeLabel = computed(() => {
  const r = route.value;
  if (!r) return;
  if (r.kind === "ergodex") {
    return t("swap.ergoDex", { fee: format.number.percent(Number(1000n - r.pool.feeNum) / 1000) });
  }
  return t("swap.sigmaUsd", {
    protocol: format.number.percent(0.02),
    service: format.number.percent(0.0022)
  });
});

const error = computed(() => {
  if (fromAmount.value && fromAvailable.value && fromAmount.value.gt(fromAvailable.value)) {
    return t("validation.maxAmount", {
      max: `${format.number.decimal(fromAvailable.value)} ${format.asset.name(fromAsset.value)}`
    });
  }
  if (request.value && !loading.value && !route.value) return t("swap.noRoute");
  return undefined;
});

// flipping buys what was sold, so it must pass the same check as picking it to buy
const canFlip = computed(
  () => !!toTokenId.value && asset(toTokenId.value).balance.gt(0) && canBuy(fromTokenId.value)
);

function flip() {
  if (!toTokenId.value || !canFlip.value) return;
  const from = fromTokenId.value;
  fromTokenId.value = toTokenId.value;
  toTokenId.value = from;
  fromAmount.value = toAmount.value;
}

function swap() {
  const req = request.value;
  const minAmountOut = route.value?.amountOut;
  if (!req || minAmountOut === undefined) return;

  openTransactionSignDialog({
    transactionBuilder: async () => {
      try {
        return await createSwapTransaction(req, minAmountOut, () => ({
          pools: pools.value,
          bank: bank.value
        }));
      } catch (e) {
        if (e instanceof PriceChangedError) throw new Error(t("swap.priceChanged"), { cause: e });
        throw e;
      }
    },
    onSuccess: () => (fromAmount.value = undefined)
  });
}

function udec(amount: BigNumber, decimals: number): bigint {
  return BigInt(undecimalize(amount, decimals).toFixed(0, 1));
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex min-h-0 grow flex-col gap-4 overflow-y-auto p-4">
      <div class="flex flex-col gap-1.5">
        <div class="relative flex flex-col gap-2">
          <AssetInputSelect
            id="swap-from"
            v-model:amount="fromAmount"
            v-model:selected-asset="fromAsset"
            :reserved-amount="isErg(fromTokenId) ? reservedErgAmount : undefined"
            :assets="fromAssets"
            :loading="loading"
            :invalid="!!error"
            :described-by="error ? ERROR_ID : undefined"
          />
          <AssetInputSelect
            id="swap-to"
            :amount="toAmount"
            v-model:selected-asset="toAsset"
            readonly
            :assets="toAssets"
            :loading="loading"
          />

          <Button
            id="swap-flip-assets"
            :disabled="!canFlip"
            tabindex="-1"
            size="icon"
            variant="outline"
            class="group bg-background dark:bg-background hover:bg-accent dark:hover:bg-accent absolute top-1/2 left-1/2 z-10 size-8 -translate-x-1/2 -translate-y-1/2 disabled:opacity-100"
            @click="flip"
          >
            <ArrowDownIcon class="group-hover:hidden in-disabled:opacity-50" />
            <ArrowDownUpIcon class="hidden group-hover:block" />
          </Button>
        </div>

        <p
          v-if="error"
          :id="ERROR_ID"
          role="alert"
          data-form-error
          class="text-destructive flex items-start gap-1.5 text-xs leading-4"
        >
          <CircleAlertIcon class="size-3.5 shrink-0 translate-y-px" aria-hidden="true" />
          {{ error }}
        </p>
      </div>

      <div v-if="route && rate" class="space-y-0.5 px-2 text-xs tabular-nums">
        <div class="text-muted-foreground flex h-5 items-center justify-between">
          <div>
            {{
              format.number.namedCurrency(1, format.asset.name(fromAsset)) +
              " = " +
              format.number.namedCurrency(rate, format.asset.name(toAsset), Math.min(toDecimals, 4))
            }}
          </div>
        </div>
        <div class="flex h-5 items-center justify-between">
          <div class="font-medium">{{ t("swap.route") }}</div>
          <div data-swap-route :data-route-kind="route.kind">{{ routeLabel }}</div>
        </div>
        <div v-if="priceImpact !== undefined" class="flex h-5 items-center justify-between">
          <div class="font-medium">{{ t("swap.priceImpact") }}</div>
          <div
            data-swap-price-impact
            :class="{ 'text-destructive': priceImpact > HIGH_PRICE_IMPACT }"
          >
            {{ format.number.percent(priceImpact) }}
          </div>
        </div>
        <div class="flex h-5 items-center justify-between">
          <div class="flex items-center gap-1 font-medium">
            {{ t("transaction.sign.networkFee") }}
            <TooltipProvider :delay-duration="100">
              <Popover>
                <Tooltip>
                  <TooltipTrigger as-child>
                    <PopoverTrigger
                      ref="adjust-fee-trigger"
                      data-swap-adjust-fee
                      :aria-label="t('transaction.send.adjustFee')"
                      class="text-muted-foreground hover:text-foreground aria-expanded:text-foreground cursor-pointer"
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
            </TooltipProvider>
          </div>
          <div>{{ format.number.namedCurrency(txFee.value, "ERG") }}</div>
        </div>
      </div>
    </div>

    <ActionFooter>
      <TxActionButton id="swap-submit" :disabled="!route || !!error" @click="swap">
        {{ t("common.swap") }}
      </TxActionButton>
    </ActionFooter>
  </div>
</template>
