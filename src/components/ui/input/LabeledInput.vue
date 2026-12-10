<script setup lang="ts">
import { computed, HTMLAttributes, useId, useTemplateRef } from "vue";
import { useFormField } from "../form/useFormField";
import InputBox from "./InputBox.vue";

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  id?: string;
  label: string;
  class?: HTMLAttributes["class"];
  /** Ids of elements that describe the input, besides the field's error and description. */
  describedBy?: string;
}>();

const model = defineModel<string>();

const field = useFormField();
const fallbackId = useId();
const inputId = computed(() => props.id ?? field?.id ?? fallbackId);
const input = useTemplateRef("input");
const describedBy = computed(
  () => [field?.describedBy.value, props.describedBy].filter(Boolean).join(" ") || undefined
);

defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <InputBox :label="props.label" :for="inputId" :class="props.class">
    <input
      :id="inputId"
      ref="input"
      v-model="model"
      v-bind="$attrs"
      data-slot="input"
      :aria-invalid="field?.invalid.value || undefined"
      :aria-describedby="describedBy"
      class="placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground h-5 w-full min-w-0 bg-transparent font-medium outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
    />

    <template v-if="$slots.end" #end>
      <slot name="end" />
    </template>
    <template v-if="$slots.footer" #footer>
      <slot name="footer" />
    </template>
  </InputBox>
</template>
