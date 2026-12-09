<script setup lang="ts">
import type { NameResolution } from "@/chains/ergo/services/nameService";

defineProps<{ resolution: NameResolution }>();
</script>

<template>
  <!-- names are isolated, as direction characters in them could reorder the text around -->
  <i18n-t
    v-if="resolution.name !== resolution.entered"
    keypath="nameService.enteredAs"
    tag="span"
    scope="global"
    data-entered-name
    class="text-muted-foreground text-xs leading-4 wrap-anywhere"
  >
    <template #entered
      ><bdi class="text-foreground font-medium">{{ resolution.entered }}</bdi></template
    >
    <template #name
      ><bdi class="text-foreground font-medium">{{ resolution.name }}</bdi></template
    >
  </i18n-t>
</template>
