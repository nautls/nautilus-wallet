<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { onBeforeUnmount, onMounted, ref } from "vue";
import { cn } from "@/common/utils";

const props = defineProps<{ class?: HTMLAttributes["class"] }>();

const footer = ref<HTMLElement>();
const covering = ref(false);

let scroller: HTMLElement | undefined;
let resizeObserver: ResizeObserver | undefined;
let mutationObserver: MutationObserver | undefined;

function findScroller(): HTMLElement | undefined {
  const sibling = footer.value?.previousElementSibling;
  if (!(sibling instanceof HTMLElement)) return;
  return sibling.querySelector<HTMLElement>("[data-reka-scroll-area-viewport]") ?? sibling;
}

function measure() {
  if (!scroller) return;
  covering.value = scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1;
}

// content can grow without scrolling (async data, expanding sections), so its size is watched too
function observeContent() {
  if (!scroller || !resizeObserver) return;
  resizeObserver.disconnect();
  resizeObserver.observe(scroller);
  for (const child of scroller.children) resizeObserver.observe(child);
}

onMounted(() => {
  scroller = findScroller();
  if (!scroller) return;

  scroller.addEventListener("scroll", measure, { passive: true });
  resizeObserver = new ResizeObserver(measure);
  mutationObserver = new MutationObserver(() => {
    observeContent();
    measure();
  });
  mutationObserver.observe(scroller, { childList: true });
  observeContent();
  measure();
});

onBeforeUnmount(() => {
  scroller?.removeEventListener("scroll", measure);
  resizeObserver?.disconnect();
  mutationObserver?.disconnect();
});
</script>

<template>
  <div
    ref="footer"
    data-slot="action-footer"
    :data-covering="covering || undefined"
    :class="
      cn(
        'bg-background relative z-10 flex shrink-0 flex-col gap-3 p-4 transition-shadow duration-200',
        'data-covering:shadow-[0_-1px_3px_0_rgb(0_0_0/0.1),0_-1px_2px_-1px_rgb(0_0_0/0.1)]',
        'dark:data-covering:shadow-[0_-1px_0_var(--border),0_-4px_12px_-2px_rgb(0_0_0/0.6)]',
        props.class
      )
    "
  >
    <slot />
  </div>
</template>
