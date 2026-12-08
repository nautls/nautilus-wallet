<script setup lang="ts">
import {
  computed,
  HTMLAttributes,
  onMounted,
  reactive,
  ref,
  useId,
  useTemplateRef,
  watch
} from "vue";
import { required, withMessage } from "@regle/rules";
import { ArrowDownUpIcon, ArrowUpLeftIcon, TrashIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { AssetBalance } from "@/stores/walletStore";
import { AssetIcon } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form";
import { BigNumber, bn } from "@/common/bigNumber";
import { cn } from "@/common/utils";
import { useFormat } from "@/composables/useFormat";
import { useChildRegle } from "@/composables/useValidationScope";
import { MaskOptions, useNumericMask } from "@/composables/useNumericMask";
import { bigNumberMaxValue, bigNumberMinValue, staticBigNumber } from "@/validators";

interface Props {
  disposable?: boolean;
  disabled?: boolean;
  validate?: boolean;
  invalid?: boolean;
  describedBy?: string;
  label?: string;
  asset: AssetBalance;
  modelValue?: BigNumber;
  reservedAmount?: BigNumber;
  minAmount?: BigNumber;
  class?: HTMLAttributes["class"];
  inputClass?: HTMLAttributes["class"];
  /** Whether the amount can be typed in fiat. */
  fiatToggle?: boolean;
}

const MAX_ASSET_NAME_LEN = 16;
const MIN_FIAT_PRECISION = 4;
const MAX_FIAT_PRECISION = 8;

const props = withDefaults(defineProps<Props>(), {
  disposable: false,
  validate: true,
  modelValue: undefined,
  reservedAmount: undefined,
  minAmount: undefined,
  class: undefined,
  inputClass: undefined,
  fiatToggle: true
});

let basePrecision = props.asset.metadata?.decimals ?? 0;
let fiatPrecision = MIN_FIAT_PRECISION;

const emit = defineEmits(["remove", "update:modelValue"]);

const inputEl = useTemplateRef("value-input");
const inputId = useId();
const maskOpt = reactive<MaskOptions>({ numeralDecimalScale: basePrecision });

const {
  value: internalValue,
  patchOptionsQuietly,
  patchOptions
} = useNumericMask(inputEl, maskOpt);

const app = useAppStore();
const assets = useAssetsStore();
const format = useFormat();
const { t } = useI18n();

const isHovered = ref(false);
const isDenom = ref(false);

onMounted(() => {
  if (props.asset.metadata?.decimals || !props.asset.balance.eq(1)) return;
  internalValue.value = props.asset.balance;
});

watch(
  () => props.asset,
  () => {
    basePrecision = props.asset.metadata?.decimals ?? 0;
    patchOptions({ numeralDecimalScale: basePrecision });
  }
);

const ergPrice = computed(() => assets.ergPrice);
const isConvertible = computed(() => ergPrice.value && tokenRate(props.asset.tokenId));

const denomValue = computed(() => convert(internalValue.value, isDenom.value ? "base" : "denom"));
const baseValue = computed(
  () =>
    (isDenom.value ? denomValue.value : internalValue.value)?.decimalPlaces(basePrecision) ?? bn(0)
);

const balance = computed(() => props.asset.balance);
const available = computed(() => {
  const av =
    props.reservedAmount && balance.value.gte(props.reservedAmount)
      ? balance.value.minus(props.reservedAmount)
      : balance.value;

  return convert(av, "auto");
});

function convert(value: BigNumber | undefined | null, to: "base" | "denom" | "auto"): BigNumber {
  if (!isConvertible.value || !value) return value ?? bn(0);
  if (to === "auto") return isDenom.value ? convert(value, "denom") : value;

  const assetPrice = priceFor(props.asset.tokenId);
  fiatPrecision = getPrecision(assetPrice);

  return to === "denom"
    ? value.times(assetPrice).decimalPlaces(fiatPrecision, BigNumber.ROUND_HALF_UP)
    : value.dividedBy(assetPrice);
}

function getPrecision(n: BigNumber) {
  const precision = getZerosAfterDecimal(n) + MIN_FIAT_PRECISION;
  return precision > MAX_FIAT_PRECISION ? MAX_FIAT_PRECISION : precision;
}

function getZerosAfterDecimal(n: BigNumber) {
  const bigNumberStr = n.toString();
  const decimalIndex = bigNumberStr.indexOf(".");
  if (decimalIndex === -1) return 0;

  let zeroCount = 0;
  for (let i = decimalIndex + 1; i < bigNumberStr.length; i++) {
    if (bigNumberStr[i] !== "0") break;
    zeroCount++;
  }

  return zeroCount;
}

const formattedDenom = computed(() =>
  format.number.decimal(
    denomValue.value,
    isDenom.value ? (props.asset.metadata?.decimals ?? 0) : fiatPrecision
  )
);

const baseCurrencyName = computed(() =>
  isDenom.value
    ? format.string.uppercase(app.settings.conversionCurrency)
    : format.asset.name(props.asset, MAX_ASSET_NAME_LEN)
);

const denomCurrencyName = computed(() =>
  isDenom.value
    ? format.asset.name(props.asset, MAX_ASSET_NAME_LEN)
    : format.string.uppercase(app.settings.conversionCurrency)
);

const minRequired = computed(() =>
  props.reservedAmount && props.minAmount
    ? props.reservedAmount.plus(props.minAmount)
    : props.minAmount || props.reservedAmount || bn(0)
);

const { r$ } = useChildRegle(
  { balance: staticBigNumber(props.asset.balance), internalValue: staticBigNumber(internalValue) },
  computed(() => ({
    balance: {
      bigNumberMinValue: withMessage(
        bigNumberMinValue(convert(minRequired.value, "auto") ?? bn(0)),
        ({ $params: [min] }) =>
          t("transaction.send.minNamedAssetError", {
            min: format.number.decimal(min),
            asset: baseCurrencyName.value
          })
      )
    },
    internalValue: {
      required: withMessage(required, () => t("transaction.send.requiredAmountError")),
      bigNumberMinValue: bigNumberMinValue(convert(props.minAmount, "auto") || bn(0)),
      bigNumberMaxValue: bigNumberMaxValue(available.value)
    }
  })),
  { autoDirty: false }
);

watch(internalValue, (newVal) => {
  emit(
    "update:modelValue",
    (isDenom.value ? denomValue.value : newVal)?.decimalPlaces(basePrecision)
  );
});

watch(
  () => props.modelValue,
  (newVal) => {
    if (!newVal) {
      if (internalValue.value) internalValue.value = null;
      return;
    }
    if (baseValue.value.eq(newVal)) return;
    internalValue.value = convert(newVal, "auto");
  }
);

function toggleDenominating() {
  const currentValue = internalValue.value;
  const isMaxAvailable = currentValue?.eq(available.value) ?? false;

  patchOptionsQuietly({
    numeralDecimalScale: isDenom.value ? basePrecision : fiatPrecision
  });

  isDenom.value = !isDenom.value;
  internalValue.value = isMaxAvailable
    ? available.value
    : convert(currentValue, isDenom.value ? "denom" : "base");
}

function setHover(val: boolean) {
  if (val === isHovered.value) return;
  isHovered.value = val;
}

function setMaxValue() {
  internalValue.value = available.value;
}

function setInputFocus() {
  inputEl.value?.focus();
}

function priceFor(tokenId: string): BigNumber {
  const rate = tokenRate(tokenId);
  if (!rate || !ergPrice.value) return bn(0);
  return bn(rate).multipliedBy(ergPrice.value);
}

function tokenRate(tokenId: string): number {
  return assets.ergRate(tokenId);
}
</script>

<template>
  <FormField :validation="props.validate ? r$ : undefined">
    <div
      :class="
        cn(
          'border-input dark:bg-input/30 relative flex w-full cursor-text flex-col gap-1 rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs transition-[color,box-shadow] outline-none',
          'has-[input:focus]:border-ring has-[input:focus]:ring-ring/50 has-[input:focus]:ring-3',
          'has-aria-invalid:ring-destructive/20 dark:has-aria-invalid:ring-destructive/40 has-aria-invalid:border-destructive',
          'has-aria-invalid:has-[input:focus]:ring-destructive/20 dark:has-aria-invalid:has-[input:focus]:ring-destructive/40 has-aria-invalid:has-[input:focus]:border-destructive',
          props.disabled && 'border-input/50 cursor-not-allowed has-[input:focus]:ring-0',
          props.class
        )
      "
      @click.prevent.stop="setInputFocus()"
      @mouseover="setHover(true)"
      @mouseout="setHover(false)"
    >
      <Button
        v-if="disposable && !props.disabled"
        v-show="isHovered"
        type="button"
        tabindex="-1"
        size="icon"
        variant="outline"
        class="bg-background ring-input absolute -top-2 -right-2 size-6 cursor-pointer rounded-full border-0 ring-1"
        :aria-label="t('common.remove')"
        @click.prevent.stop="emit('remove')"
      >
        <TrashIcon class="m-auto size-4 p-0.5" />
      </Button>

      <label
        v-if="props.label"
        :for="inputId"
        class="text-muted-foreground cursor-text text-xs font-medium select-none"
      >
        {{ props.label }}
      </label>

      <div class="flex flex-row gap-2 text-sm">
        <input
          :id="inputId"
          ref="value-input"
          :disabled="props.disabled"
          :aria-invalid="(props.validate && r$.$error) || props.invalid ? true : undefined"
          :aria-describedby="props.describedBy"
          :class="
            cn(
              'placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground w-full min-w-24 bg-transparent font-medium outline-hidden disabled:cursor-not-allowed disabled:opacity-50',
              props.inputClass
            )
          "
          placeholder="0"
          @blur="r$.$touch()"
        />

        <div class="w-auto min-w-max select-none">
          <slot
            v-if="$slots.asset"
            name="asset"
            :base-currency-name="baseCurrencyName"
            :asset="asset"
          />
          <div
            v-else
            class="flex flex-row items-center gap-1"
            :class="props.disabled && 'opacity-50'"
          >
            <span class="grow text-sm font-medium whitespace-nowrap">
              {{ baseCurrencyName }}
            </span>
            <AssetIcon class="size-4" :token-id="asset.tokenId" :type="asset.metadata?.type" />
          </div>
        </div>
      </div>

      <div class="flex flex-row gap-2 select-none">
        <div class="text-muted-foreground flex grow flex-row items-center gap-1 text-xs">
          <template v-if="isConvertible">
            <Button
              v-if="props.fiatToggle"
              :disabled="props.disabled"
              type="button"
              tabindex="-1"
              variant="minimal"
              size="condensed"
              class="gap-1 text-xs [&_svg]:size-3"
              @click="toggleDenominating"
            >
              <span>{{ formattedDenom }} {{ denomCurrencyName }}</span>
              <ArrowDownUpIcon class="size-3"
            /></Button>
            <span v-else :class="disabled && 'opacity-50'"
              >{{ formattedDenom }} {{ denomCurrencyName }}</span
            >
          </template>
          <span v-else :class="disabled && 'opacity-50'">{{ t("asset.noConversionRate") }}</span>
        </div>

        <template v-if="props.asset.balance.isPositive()">
          <HiddenAmount
            v-if="app.settings.hideBalances"
            class="text-muted-foreground text-xs"
            :class="props.disabled && 'opacity-50'"
          />
          <Button
            v-else
            type="button"
            tabindex="-1"
            variant="minimal"
            :disabled="props.disabled"
            size="condensed"
            :class="
              cn(
                'gap-1 text-xs [&_svg]:size-3',
                props.disabled && 'pointer-events-none cursor-not-allowed'
              )
            "
            @click="setMaxValue()"
            ><ArrowUpLeftIcon /> {{ format.number.decimal(available) }}</Button
          >
        </template>
      </div>
    </div>
  </FormField>
</template>
