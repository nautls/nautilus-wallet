<script setup lang="ts">
import { ref, useId } from "vue";
import { ChevronDownIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { CopyButton } from "@/components/ui/copy-button";
import AddressText from "./AddressText.vue";
import FittedAddress from "./FittedAddress.vue";

defineProps<{
  address: string;
  /** Of a contract address, shown with the full address. */
  scriptHash?: string;
  /** Keeps the script hash visible, for Ledger users to compare with their device. */
  showHash?: boolean;
}>();

const { t } = useI18n();
const id = useId();
const expanded = ref(false);
</script>

<template>
  <div class="text-muted-foreground flex flex-col gap-2 text-xs">
    <div class="flex items-start gap-2">
      <div v-if="expanded" class="min-w-0 grow">
        <AddressText :id="id" data-output-address :address="address" />
        <CopyButton :content="address" class="ml-1.5 size-2.5" />
      </div>
      <!-- the address fills what the copy button leaves, as it fits itself to its own width -->
      <div v-else class="flex min-w-0 grow items-center gap-1.5">
        <FittedAddress :id="id" data-output-address :address="address" class="min-w-0 grow" />
        <CopyButton :content="address" class="size-2.5 shrink-0" />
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
