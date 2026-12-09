<script setup lang="ts">
import { useFormField } from "../form/useFormField";

const field = useFormField();
</script>

<template>
  <!-- the ::after covers the whole box, so a click anywhere in it opens the list -->
  <button
    type="button"
    data-input-box-trigger
    class="flex h-5 w-full min-w-0 cursor-pointer items-center text-left font-medium outline-none after:absolute after:inset-0"
    :aria-invalid="field?.invalid.value || undefined"
    :aria-describedby="field?.describedBy.value"
  >
    <slot />
  </button>
</template>
