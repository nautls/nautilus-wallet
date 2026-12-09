<script setup lang="ts">
import type { HTMLAttributes } from "vue";
import { cn } from "@/common/utils";

const props = defineProps<{
  label?: string;
  /** The id of the control the label names. */
  for?: string;
  class?: HTMLAttributes["class"];
}>();

function focusInput(event: MouseEvent) {
  if ((event.target as Element).closest("button, a, input, label")) return;
  (event.currentTarget as HTMLElement).querySelector("input")?.focus();
}
</script>

<template>
  <div
    data-slot="input-box"
    :class="
      cn(
        'group/input-box border-input dark:bg-input/30 relative flex w-full cursor-text items-center gap-2 rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs transition-[color,box-shadow] outline-none',
        'has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:border-ring has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-ring/50 has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-3',
        'has-aria-invalid:ring-destructive/20 dark:has-aria-invalid:ring-destructive/40 has-aria-invalid:border-destructive',
        'has-aria-invalid:has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-destructive/20 dark:has-aria-invalid:has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-destructive/40 has-aria-invalid:has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:border-destructive',
        'has-[input:disabled]:border-input/50 has-[input:disabled]:cursor-not-allowed',
        props.class
      )
    "
    @click="focusInput"
  >
    <div class="flex min-w-0 grow flex-col gap-1">
      <label
        v-if="props.label"
        :for="props.for"
        class="text-muted-foreground h-4 min-w-0 cursor-[inherit] truncate text-xs select-none group-has-[input:disabled]/input-box:opacity-50"
      >
        {{ props.label }}
      </label>
      <slot />
    </div>

    <div v-if="$slots.end" class="flex shrink-0 items-center gap-1">
      <slot name="end" />
    </div>
  </div>
</template>
