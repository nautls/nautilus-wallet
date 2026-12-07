<script setup lang="ts">
import { ref } from "vue";
import { ArrowDownIcon, ArrowDownUpIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import type { BigNumber } from "@/common/bigNumber";
import AssetInputSelect, { type SelectableAsset } from "./AssetInputSelect.vue";

const props = defineProps<{
  /** Prefixes the ids of the inputs and the flip button. */
  idPrefix: string;
  fromAssets: SelectableAsset[];
  toAssets: SelectableAsset[];
  fromReservedAmount?: BigNumber;
  canFlip: boolean;
  loading?: boolean;
  disabled?: boolean;
  invalidField?: "from" | "to";
  /** The id of the error message, read out on the invalid field. */
  errorId?: string;
}>();

const emit = defineEmits<{ (e: "flip"): void }>();

const fromAmount = defineModel<BigNumber | undefined>("fromAmount");
const fromAsset = defineModel<SelectableAsset | undefined>("fromAsset");
const toAmount = defineModel<BigNumber | undefined>("toAmount");
const toAsset = defineModel<SelectableAsset | undefined>("toAsset");

const { t } = useI18n();

/** Half-turns of the flip button's icon, which spins once per flip. */
const flips = ref(0);

function flip() {
  if (!props.canFlip) return;
  flips.value++;
  emit("flip");
}
</script>

<template>
  <div class="relative flex flex-col gap-2">
    <AssetInputSelect
      :id="`${props.idPrefix}-from`"
      v-model:amount="fromAmount"
      v-model:selected-asset="fromAsset"
      :label="t('swap.youPay')"
      :reserved-amount="props.fromReservedAmount"
      :assets="props.fromAssets"
      :loading="props.loading"
      :disabled="props.disabled"
      :invalid="props.invalidField === 'from'"
      :described-by="props.invalidField === 'from' ? props.errorId : undefined"
    />
    <AssetInputSelect
      :id="`${props.idPrefix}-to`"
      v-model:amount="toAmount"
      v-model:selected-asset="toAsset"
      :label="t('swap.youReceive')"
      :assets="props.toAssets"
      :fiat-toggle="false"
      :loading="props.loading"
      :disabled="props.disabled"
      :invalid="props.invalidField === 'to'"
      :described-by="props.invalidField === 'to' ? props.errorId : undefined"
      class="bg-muted/60 dark:bg-input/10"
    />

    <!-- the ring cuts a notch into both cards so the button sits between them -->
    <Button
      :id="`${props.idPrefix}-flip-assets`"
      :disabled="!props.canFlip"
      :aria-label="t('swap.reverse')"
      tabindex="-1"
      size="icon"
      variant="outline"
      class="group bg-background dark:bg-background hover:bg-accent dark:hover:bg-accent ring-background absolute top-1/2 left-1/2 z-10 size-9 -translate-x-1/2 -translate-y-1/2 rounded-xl ring-4 disabled:opacity-100"
      @click="flip"
    >
      <span
        class="flex transition-transform duration-300 ease-out motion-reduce:transition-none"
        :style="{ transform: `rotate(${flips * 180}deg)` }"
      >
        <ArrowDownIcon class="size-4 group-hover:hidden in-disabled:opacity-50" />
        <ArrowDownUpIcon class="hidden size-4 group-hover:block" />
      </span>
    </Button>
  </div>
</template>
