<script setup lang="ts">
import { useVModel } from "@vueuse/core";
import { ChevronsUpDownIcon, Loader2Icon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { PopoverTrigger } from "@/components/ui/popover";
import type { AssetBalance } from "@/stores/walletStore";
import { type BigNumber, bn } from "@/common/bigNumber";
import AssetIcon from "./AssetIcon.vue";
import AssetInput from "./AssetInput.vue";
import AssetSelect from "./AssetSelect.vue";

export interface SelectableAsset extends AssetBalance {
  disabled?: boolean;
}

// a negative balance hides the max button, which would offer 0 of nothing
const EMPTY_ASSET: SelectableAsset = { tokenId: "EMPTY_ASSET", balance: bn(-1) };
const { t } = useI18n();

interface Props {
  loading?: boolean;
  assets: SelectableAsset[];
  selectedAsset: SelectableAsset | undefined;
  amount: BigNumber | undefined;
  reservedAmount?: BigNumber;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  label?: string;
  fiatToggle?: boolean;
}

const props = withDefaults(defineProps<Props>(), { fiatToggle: true });

const emits = defineEmits<{
  (e: "update:selectedAsset", payload: SelectableAsset): void;
  (e: "update:amount", payload: BigNumber): void;
}>();

const selectedAsset = useVModel(props, "selectedAsset", emits, { passive: true });
const amount = useVModel(props, "amount", emits, { passive: true });
</script>

<template>
  <AssetInput
    v-model="amount"
    input-class="text-lg"
    :validate="false"
    :invalid="props.invalid"
    :described-by="props.describedBy"
    :label="props.label"
    :reserved-amount="props.reservedAmount"
    :disabled="!selectedAsset || props.disabled"
    :asset="selectedAsset ?? EMPTY_ASSET"
    :fiat-toggle="props.fiatToggle"
    class="gap-2 px-4 py-3"
  >
    <template #asset="{ asset, baseCurrencyName }">
      <AssetSelect v-model="selectedAsset" :assets="props.assets">
        <PopoverTrigger as-child>
          <Button
            :disabled="props.disabled"
            :variant="selectedAsset ? 'outline' : 'default'"
            class="px-2.5"
            @click.prevent.stop
          >
            <template v-if="selectedAsset">
              <AssetIcon class="size-4" :token-id="asset.tokenId" :type="asset.metadata?.type" />
              {{ baseCurrencyName }}
            </template>
            <div v-else class="pl-1">{{ t("common.select") }}</div>

            <Loader2Icon v-if="props.loading" class="size-4 animate-spin opacity-50" />
            <ChevronsUpDownIcon v-else class="size-4 opacity-50" />
          </Button>
        </PopoverTrigger>
      </AssetSelect>
    </template>
  </AssetInput>
</template>
