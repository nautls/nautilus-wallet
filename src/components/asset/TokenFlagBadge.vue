<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { TokenFlag } from "@/stores/assetsStore";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/common/utils";
import { TOKEN_FLAG_ICONS } from ".";

const props = defineProps<{
  flag: TokenFlag;
  /** Inside another control, the badge can't take focus: the tooltip shows on hover only. */
  focusable?: boolean;
  class?: string;
}>();

const { t } = useI18n();
</script>

<template>
  <TooltipProvider :delay-duration="100">
    <Tooltip>
      <TooltipTrigger as-child>
        <span
          :data-token-flag="props.flag"
          :tabindex="props.focusable ? 0 : undefined"
          :class="
            cn(
              'text-warning-text focus-visible:ring-ring/50 -m-1 inline-flex shrink-0 rounded-sm p-1 outline-none focus-visible:ring-3',
              props.class
            )
          "
        >
          <component :is="TOKEN_FLAG_ICONS[props.flag]" class="size-3.5" aria-hidden="true" />
          <span class="sr-only">{{ t(`asset.flagged.${props.flag}`) }}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent :collision-padding="16">
        {{ t(`asset.flagged.${props.flag}`) }}
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
