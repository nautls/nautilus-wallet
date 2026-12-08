<script setup lang="ts">
import type { ScrollAreaRootProps } from "reka-ui";
import type { HTMLAttributes } from "vue";
import { computed, ref } from "vue";
import { reactiveOmit } from "@vueuse/core";
import { cn } from "@/common/utils";
import { ScrollAreaCorner, ScrollAreaRoot, ScrollAreaViewport } from "reka-ui";
import { BOTTOM_EDGE_SHADOW, TOP_EDGE_SHADOW, useScrollEdges } from "@/composables/useScrollEdges";
import ScrollBar from "./ScrollBar.vue";

const props = defineProps<
  ScrollAreaRootProps & {
    class?: HTMLAttributes["class"];
    hideOutline?: boolean;
    /** Casts a shadow over the edges where content is cut off. */
    edgeShadows?: boolean;
  }
>();

const delegatedProps = reactiveOmit(props, "class", "hideOutline", "edgeShadows");

const viewport = ref<InstanceType<typeof ScrollAreaViewport>>();
const viewportEl = computed(() =>
  props.edgeShadows ? (viewport.value?.viewportElement as HTMLElement | undefined) : undefined
);
const { above, below } = useScrollEdges(viewportEl);
</script>

<template>
  <ScrollAreaRoot
    data-slot="scroll-area"
    v-bind="delegatedProps"
    :class="cn('relative overflow-hidden', props.class)"
  >
    <ScrollAreaViewport
      ref="viewport"
      data-slot="scroll-area-viewport"
      :class="
        cn(
          'focus-visible:ring-ring/50 size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-3 focus-visible:outline-1',
          { 'focus-visible:ring-0 focus-visible:outline-none': props.hideOutline }
        )
      "
    >
      <slot />
    </ScrollAreaViewport>
    <template v-if="edgeShadows">
      <div
        data-scroll-edge="top"
        :data-shown="above || undefined"
        aria-hidden="true"
        :class="
          cn(
            'pointer-events-none absolute inset-x-0 top-0 z-10 h-px -translate-y-px opacity-0 transition-opacity duration-200',
            TOP_EDGE_SHADOW,
            above && 'opacity-100'
          )
        "
      />
      <div
        data-scroll-edge="bottom"
        :data-shown="below || undefined"
        aria-hidden="true"
        :class="
          cn(
            'pointer-events-none absolute inset-x-0 bottom-0 z-10 h-px translate-y-px opacity-0 transition-opacity duration-200',
            BOTTOM_EDGE_SHADOW,
            below && 'opacity-100'
          )
        "
      />
    </template>
    <ScrollBar />
    <ScrollAreaCorner />
  </ScrollAreaRoot>
</template>
