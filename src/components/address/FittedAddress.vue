<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import { useResizeObserver } from "@vueuse/core";

const EDGE_LENGTH = 6;
const PROBE = "0".repeat(10);
const ELLIPSIS = "…";

const props = defineProps<{ address: string }>();

const container = useTemplateRef("container");
const probe = useTemplateRef("probe");
const fit = ref(Infinity);

// measured in bold, the widest weight shown, so the line never overflows
useResizeObserver(container, () => {
  if (!container.value || !probe.value) return;
  const charWidth = probe.value.getBoundingClientRect().width / PROBE.length;
  if (charWidth) fit.value = Math.floor(container.value.clientWidth / charWidth);
});

const shown = computed(() => {
  const address = props.address;
  if (address.length <= fit.value) return { head: address, tail: "" };

  const kept = Math.max(fit.value - 1, EDGE_LENGTH * 2); // one place for the ellipsis
  return {
    head: address.slice(0, Math.ceil(kept / 2)),
    tail: address.slice(address.length - Math.floor(kept / 2))
  };
});

const truncated = computed(() => shown.value.tail !== "");
const start = computed(() => props.address.slice(0, EDGE_LENGTH));
const end = computed(() => props.address.slice(-EDGE_LENGTH));
const middle = computed(() =>
  truncated.value
    ? [shown.value.head.slice(EDGE_LENGTH), shown.value.tail.slice(0, -EDGE_LENGTH)]
    : [props.address.slice(EDGE_LENGTH, -EDGE_LENGTH)]
);
</script>

<template>
  <!-- contained, so the unbroken line doesn't widen the layout it measures itself against -->
  <span
    ref="container"
    :data-truncated="truncated || undefined"
    class="relative block overflow-hidden font-mono whitespace-nowrap [contain:inline-size]"
  >
    <span ref="probe" class="invisible absolute font-bold" aria-hidden="true">{{ PROBE }}</span>
    <span aria-hidden="true"
      ><span class="text-foreground font-bold">{{ start }}</span
      ><span class="text-muted-foreground">{{ middle[0] }}</span
      ><template v-if="truncated"
        ><span class="text-muted-foreground">{{ ELLIPSIS + middle[1] }}</span></template
      ><span class="text-foreground font-bold">{{ end }}</span></span
    >
    <span class="sr-only">{{ address }}</span>
  </span>
</template>
