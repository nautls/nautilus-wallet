<script setup lang="ts">
import { ref, useTemplateRef } from "vue";
import LabeledInput from "./LabeledInput.vue";
import PasswordToggle from "./PasswordToggle.vue";

const props = defineProps<{ label: string; disabled?: boolean }>();

const visible = ref(false);
const field = useTemplateRef("field");

defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <LabeledInput
    ref="field"
    :label="props.label"
    :disabled="props.disabled"
    :type="visible ? 'text' : 'password'"
  >
    <template #end>
      <PasswordToggle v-model:visible="visible" :disabled="props.disabled" />
    </template>
  </LabeledInput>
</template>
