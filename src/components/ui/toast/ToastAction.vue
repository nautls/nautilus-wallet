<script setup lang="ts">
import { reactiveOmit } from "@vueuse/core";
import { cn } from "@/common/utils";
import { ToastAction, type ToastActionProps, useForwardProps } from "reka-ui";
import type { HTMLAttributes } from "vue";

const props = defineProps<ToastActionProps & { class?: HTMLAttributes["class"] }>();

const forwardedProps = useForwardProps(reactiveOmit(props, "class"));
</script>

<template>
  <ToastAction
    v-bind="forwardedProps"
    :class="
      cn(
        'hover:bg-secondary focus:ring-ring group-[.destructive]:border-muted/40 hover:group-[.destructive]:border-destructive/30 hover:group-[.destructive]:bg-destructive hover:group-[.destructive]:text-destructive-foreground focus:group-[.destructive]:ring-destructive inline-flex h-8 shrink-0 items-center justify-center rounded-md border bg-transparent px-3 text-sm font-medium transition-colors focus:ring-1 focus:outline-hidden disabled:pointer-events-none disabled:opacity-50',
        props.class
      )
    "
  >
    <slot />
  </ToastAction>
</template>
