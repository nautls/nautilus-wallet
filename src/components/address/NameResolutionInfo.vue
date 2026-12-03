<script setup lang="ts">
import { computed } from "vue";
import type { NameResolution } from "@/chains/ergo/services/nameService";
import AddressText from "./AddressText.vue";
import UnverifiedNameWarning from "./UnverifiedNameWarning.vue";

const props = defineProps<{
  resolution: NameResolution;
  inForm?: boolean;
}>();

const renamed = computed(() => props.resolution.name !== props.resolution.entered);
const inlineService = computed(() => !renamed.value && !props.inForm);
</script>

<template>
  <!-- names are isolated, as direction characters in them could reorder the text around -->
  <span data-name-resolution class="text-muted-foreground flex flex-col gap-1 text-xs leading-4">
    <AddressText v-if="inForm" data-resolved-address :address="resolution.address" />

    <i18n-t
      v-if="renamed"
      keypath="nameService.enteredAs"
      tag="span"
      scope="global"
      class="wrap-anywhere"
    >
      <template #entered
        ><bdi class="text-foreground font-medium">{{ resolution.entered }}</bdi></template
      >
      <template #name
        ><bdi class="text-foreground font-medium">{{ resolution.name }}</bdi></template
      >
    </i18n-t>
    <i18n-t
      v-else-if="inlineService"
      keypath="nameService.nameResolvedBy"
      tag="span"
      scope="global"
      class="wrap-anywhere"
    >
      <template #name
        ><bdi class="text-foreground font-medium">{{ resolution.name }}</bdi></template
      >
      <template #service
        ><bdi>{{ resolution.service.name }}</bdi></template
      >
      <template #warning><UnverifiedNameWarning /></template>
    </i18n-t>

    <span v-if="!inlineService" class="flex items-center gap-1">
      <i18n-t keypath="nameService.resolvedBy" tag="span" scope="global" class="wrap-anywhere">
        <template #service
          ><bdi>{{ resolution.service.name }}</bdi></template
        >
      </i18n-t>
      <UnverifiedNameWarning />
    </span>
  </span>
</template>
