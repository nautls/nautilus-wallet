<script setup lang="ts">
import { computed } from "vue";
import { CopyButton } from "@/components/ui/copy-button";
import type { NameResolution } from "@/chains/ergo/services/nameService";
import UnverifiedNameWarning from "./UnverifiedNameWarning.vue";

const props = defineProps<{
  resolution: NameResolution;
  /** Shown under the field that holds the name, so it's only repeated if it resolved as another. */
  inForm?: boolean;
}>();

const renamed = computed(() => props.resolution.name !== props.resolution.entered);
const inlineService = computed(() => !renamed.value && !props.inForm);
</script>

<template>
  <!-- names are isolated, as direction characters in them could reorder the text around -->
  <span data-name-resolution class="text-muted-foreground flex flex-col gap-1 text-xs leading-4">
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
      <template #warning><UnverifiedNameWarning side="top" /></template>
    </i18n-t>

    <span class="text-foreground font-mono break-all">
      <span data-resolved-address>{{ resolution.address }}</span>
      <span v-if="!inForm" data-copy-resolved-address class="ml-1.5">
        <CopyButton :content="resolution.address" class="size-2.5" />
      </span>
    </span>

    <span v-if="!inlineService" class="flex items-center gap-1">
      <i18n-t keypath="nameService.resolvedBy" tag="span" scope="global" class="wrap-anywhere">
        <template #service
          ><bdi>{{ resolution.service.name }}</bdi></template
        >
      </i18n-t>
      <UnverifiedNameWarning side="bottom" />
    </span>
  </span>
</template>
