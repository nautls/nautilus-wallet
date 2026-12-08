<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { onMounted, ref, shallowRef } from "vue";
import { cn } from "@/common/utils";
import { BOTTOM_SHADOW_LAYER, useScrollEdges } from "@/composables/useScrollEdges";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();

const footer = ref<HTMLElement>();
const scroller = shallowRef<HTMLElement>();
const { below } = useScrollEdges(scroller);

onMounted(() => {
  const sibling = footer.value?.previousElementSibling;
  if (!(sibling instanceof HTMLElement)) return;
  scroller.value =
    sibling.querySelector<HTMLElement>("[data-reka-scroll-area-viewport]") ?? sibling;
});
</script>

<template>
  <div
    ref="footer"
    data-slot="action-footer"
    :data-shadow="below || undefined"
    :class="
      cn(
        'bg-background relative z-10 flex shrink-0 flex-col gap-3 p-4',
        BOTTOM_SHADOW_LAYER,
        props.class
      )
    "
  >
    <slot />
  </div>
</template>
