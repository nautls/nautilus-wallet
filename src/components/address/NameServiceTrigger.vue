<script setup lang="ts">
import { computed, type HTMLAttributes } from "vue";
import { TriangleAlertIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { NameService } from "@/chains/ergo/services/nameService";
import { cn } from "@/common/utils";

const props = withDefaults(
  defineProps<{
    service: Pick<NameService, "name">;
    /** Away from the address the tooltip asks to check. */
    side?: "top" | "bottom";
    class?: HTMLAttributes["class"];
  }>(),
  { side: "bottom", class: undefined }
);

const { t } = useI18n();

const label = computed(
  () =>
    `${t("nameService.resolvedBy", { service: props.service.name })}, ${t("nameService.unverified")}`
);
</script>

<template>
  <TooltipProvider>
    <Tooltip disable-closing-trigger ignore-non-keyboard-focus>
      <TooltipTrigger as-child>
        <button
          type="button"
          data-name-service-name
          data-unverified-name
          :aria-label="label"
          :class="
            cn(
              'text-muted-foreground hover:text-foreground [&[data-state$=open]]:text-foreground focus-visible:ring-ring inline-flex max-w-full min-w-0 items-center gap-1 rounded-sm text-xs leading-4 font-normal outline-none focus-visible:ring-1',
              props.class
            )
          "
        >
          <!-- padded, as clipping the overflow would cut the underline below the text -->
          <span
            dir="auto"
            class="decoration-muted-foreground/50 -mb-1 min-w-0 truncate pb-1 underline decoration-dotted underline-offset-3"
            >{{ service.name }}</span
          >
          <TriangleAlertIcon class="text-warning size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent :side="props.side" class="flex max-w-68 flex-col gap-1 text-wrap">
        <i18n-t keypath="nameService.resolvedBy" tag="p" scope="global" class="font-semibold">
          <template #service
            ><bdi>{{ service.name }}</bdi></template
          >
        </i18n-t>
        <p>{{ t("nameService.unverifiedDesc") }}</p>
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
