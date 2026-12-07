<script setup lang="ts">
import { computed } from "vue";
import { ArrowDownLeftIcon, ArrowUpRightIcon, EqualIcon, FlameIcon } from "@lucide/vue";
import { assetSignIconVariants, type AssetSignIconVariants } from ".";
import SwapIcon from "./SwapIcon.vue";

interface Props {
  type?: AssetSignIconVariants["variant"];
}

const props = withDefaults(defineProps<Props>(), {
  type: "positive"
});

const icon = computed(() => {
  if (props.type === "positive") {
    return ArrowDownLeftIcon;
  } else if (props.type === "negative") {
    return ArrowUpRightIcon;
  } else if (props.type === "swap") {
    return SwapIcon;
  } else if (props.type === "burn") {
    return FlameIcon;
  } else {
    return EqualIcon;
  }
});
</script>

<template>
  <component :is="icon" :class="assetSignIconVariants({ variant: type })" />
</template>
