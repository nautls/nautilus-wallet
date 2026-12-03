<script setup lang="ts">
import { useFormat } from "@/composables/useFormat";
import { AssetInfo } from "@/types/internal";
import AssetIcon from "./AssetIcon.vue";

const MAX_ICONS = 3;

defineProps<{ assets: AssetInfo[] }>();

const format = useFormat();
</script>

<template>
  <span v-if="assets.length > 0" class="inline-flex items-center gap-1">
    <span class="-my-px flex items-center -space-x-1">
      <span
        v-for="asset in assets.slice(0, MAX_ICONS)"
        :key="asset.tokenId"
        data-stacked-asset
        class="bg-background rounded-full p-px"
      >
        <AssetIcon
          class="size-3.5 rounded-full"
          :token-id="asset.tokenId"
          :type="asset.metadata?.type"
          aria-hidden="true"
        />
        <span class="sr-only">{{ format.asset.name(asset) }}</span>
      </span>
    </span>
    <span v-if="assets.length > MAX_ICONS" data-more-assets class="text-muted-foreground"
      >+{{ assets.length - MAX_ICONS }}</span
    >
  </span>
</template>
