<script setup lang="ts">
import { ref, useId } from "vue";
import { ChevronDownIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { CopyButton } from "@/components/ui/copy-button";
import { useFormat } from "@/composables/useFormat";
import AddressText from "./AddressText.vue";

/** Fits one line of a transaction review card. */
const SHORT_LENGTH = 33;

defineProps<{
  address: string;
  /** Of a contract address, shown with the full address. */
  scriptHash?: string;
  /** Keeps the script hash visible, for Ledger users to compare with their device. */
  showHash?: boolean;
}>();

const { t } = useI18n();
const format = useFormat();
const id = useId();
const expanded = ref(false);
</script>

<template>
  <div class="text-muted-foreground flex flex-col gap-2 text-xs">
    <div class="flex items-start gap-2">
      <div class="min-w-0 grow">
        <AddressText
          :id="id"
          data-output-address
          :address="expanded ? address : format.string.shorten(address, SHORT_LENGTH)"
        />
        <CopyButton :content="address" class="ml-1.5 size-2.5" />
      </div>
      <button
        type="button"
        data-address-details
        class="hover:text-foreground focus-visible:ring-ring -my-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors outline-none focus-visible:ring-1"
        :aria-label="t('address.details')"
        :aria-expanded="expanded"
        :aria-controls="id"
        @click="expanded = !expanded"
      >
        <ChevronDownIcon
          class="size-3.5 motion-safe:transition-transform"
          :class="{ 'rotate-180': expanded }"
          aria-hidden="true"
        />
      </button>
    </div>

    <div v-if="scriptHash && (expanded || showHash)" data-script-hash>
      <p>{{ t("transaction.sign.scriptHash") }}</p>
      <p class="font-mono break-all">{{ scriptHash }}</p>
    </div>
  </div>
</template>
