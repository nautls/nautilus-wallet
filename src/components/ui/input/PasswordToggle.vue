<script setup lang="ts">
import type { InputHTMLAttributes } from "vue";
import { EyeIcon, EyeOffIcon } from "@lucide/vue";
import { Button } from "../button";

defineProps<{ disabled?: InputHTMLAttributes["disabled"] }>();

const visible = defineModel<boolean>("visible", { default: false });
</script>

<template>
  <Button
    size="condensed"
    variant="minimal"
    type="button"
    tabindex="-1"
    :disabled="disabled"
    class="text-muted-foreground cursor-default [&_svg]:size-4"
    @click="visible = !visible"
  >
    <EyeOffIcon v-if="visible" />
    <EyeIcon v-else />
  </Button>
</template>
