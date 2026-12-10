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
  const target = event.target as Element;
  if (target.closest("button, a, input, label, [data-slot=input-box-footer]")) return;
  (event.currentTarget as HTMLElement).querySelector("input")?.focus();
}
</script>

<template>
  <div
    data-slot="input-box"
    :class="
      cn(
        'group/input-box border-input dark:bg-input/30 relative flex w-full cursor-text flex-col rounded-md border bg-transparent text-sm shadow-xs transition-[color,box-shadow] outline-none',
        'has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:border-ring has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-ring/50 has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-3',
        'has-aria-invalid:ring-destructive/20 dark:has-aria-invalid:ring-destructive/40 has-aria-invalid:border-destructive',
        'has-aria-invalid:has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-destructive/20 dark:has-aria-invalid:has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:ring-destructive/40 has-aria-invalid:has-[input:focus-visible,[data-input-box-trigger]:focus-visible]:border-destructive',
        'has-[input:disabled]:border-input/50 has-[input:disabled]:cursor-not-allowed',
        props.class
      )
    "
    @click="focusInput"
  >
    <div class="flex items-center gap-2 px-3 py-2">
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

    <!-- the grid row animates its height to fit the content -->
    <Transition
      enter-active-class="transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"
      leave-active-class="transition-[grid-template-rows] duration-150 ease-in motion-reduce:transition-none"
      enter-from-class="grid-rows-[0fr]"
      leave-to-class="grid-rows-[0fr]"
    >
      <div v-if="$slots.footer" class="grid cursor-default grid-rows-[1fr]">
        <div class="min-h-0 overflow-hidden">
          <div data-slot="input-box-footer" class="border-input border-t px-3 py-2">
            <slot name="footer" />
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>
