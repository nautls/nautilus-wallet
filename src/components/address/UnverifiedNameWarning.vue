<script setup lang="ts">
import { TriangleAlertIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/** `side` is where the tooltip opens, to keep it off the address it asks to check. */
defineProps<{ side: "top" | "bottom" }>();

const { t } = useI18n();
</script>

<template>
  <TooltipProvider>
    <Tooltip disable-closing-trigger ignore-non-keyboard-focus>
      <TooltipTrigger as-child>
        <button
          type="button"
          data-unverified-name
          class="text-warning focus-visible:ring-ring inline-block shrink-0 rounded-sm align-[-2px] outline-none focus-visible:ring-1"
          :aria-label="t('nameService.unverified')"
        >
          <TriangleAlertIcon class="size-3.5" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent :side="side" class="max-w-68 text-wrap">{{
        t("nameService.unverifiedDesc")
      }}</TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
