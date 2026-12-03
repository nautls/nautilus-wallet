<script setup lang="ts">
import { CopyButton } from "@/components/ui/copy-button";
import AddressText from "./AddressText.vue";

defineProps<{ address?: string }>();
</script>

<template>
  <div
    class="hover:bg-accent dark:hover:bg-accent/50 relative rounded-lg px-3 py-1.5 text-center transition-colors"
  >
    <!-- two lines for a mainnet address, with room for the button after the second -->
    <p class="w-[28.5ch] font-mono text-sm leading-5">
      <AddressText :address="address" />
      <!-- stretched over the whole block -->
      <CopyButton
        data-copy-address
        class="after:ring-ring/50 ml-1.5 size-3.5 after:absolute after:inset-0 after:rounded-lg focus-visible:ring-0 focus-visible:after:ring-3"
        :content="address"
      />
    </p>
    <slot />
  </div>
</template>
