<script setup lang="ts">
import type { BigNumber } from "@/common/bigNumber";
import { useFormat } from "@/composables/useFormat";

defineProps<{ amount: BigNumber }>();

const format = useFormat();
</script>

<template>
  <span class="whitespace-nowrap tabular-nums" :class="{ 'text-success': amount.isPositive() }">
    <span class="mr-px">{{ amount.isNegative() ? "−" : "+" }}</span>
    <span>{{ format.number.decimal(amount.abs()) }}</span>
  </span>
</template>
