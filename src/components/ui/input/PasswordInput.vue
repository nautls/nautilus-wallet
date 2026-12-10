<script setup lang="ts">
import { HTMLAttributes, InputHTMLAttributes, ref, useTemplateRef } from "vue";
import { Input } from ".";
import PasswordToggle from "./PasswordToggle.vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  id?: HTMLAttributes["id"];
  disabled?: InputHTMLAttributes["disabled"];
}>();

const showPassword = ref(false);
const input = useTemplateRef("input");

defineExpose({ input });
</script>

<template>
  <div class="relative w-full items-center">
    <Input
      :id="props.id"
      v-bind="$attrs"
      ref="input"
      :disabled="props.disabled"
      :type="showPassword ? 'text' : 'password'"
      class="pr-8"
    />
    <PasswordToggle
      v-model:visible="showPassword"
      :disabled="props.disabled"
      class="absolute inset-y-0 end-0 flex h-full items-center justify-center pr-3 pl-1"
    />
  </div>
</template>
