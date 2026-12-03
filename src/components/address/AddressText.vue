<script setup lang="ts">
const EDGE_LENGTH = 6;

defineProps<{ address?: string }>();
</script>

<template>
  <span class="font-mono break-all">
    <span class="text-foreground font-bold whitespace-nowrap">{{
      address?.slice(0, EDGE_LENGTH)
    }}</span>
    <span class="text-muted-foreground">{{ address?.slice(EDGE_LENGTH, -EDGE_LENGTH) }}</span>
    <span class="text-foreground font-bold whitespace-nowrap">{{
      address?.slice(-EDGE_LENGTH)
    }}</span>
  </span>
</template>
