<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { NameService } from "@/chains/ergo/services/nameService";

defineProps<{ service: NameService }>();

const { t } = useI18n();
</script>

<template>
  <div class="text-muted-foreground flex min-w-0 flex-col gap-1 text-xs">
    <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <bdi class="text-foreground text-sm font-medium wrap-anywhere">{{ service.name }}</bdi>
      <span
        data-third-party
        class="bg-muted text-foreground shrink-0 rounded-full px-1.5 py-0.5 text-[0.65rem] leading-none font-semibold whitespace-nowrap"
        >{{ t("nameService.thirdParty") }}</span
      >
    </span>
    <i18n-t
      :keypath="service.kind === 'prefix' ? 'nameService.prefixes' : 'nameService.suffixes'"
      tag="span"
      scope="global"
      class="wrap-anywhere"
    >
      <template #affixes
        ><bdi class="text-foreground font-medium">{{ service.affixes.join(", ") }}</bdi></template
      >
    </i18n-t>
    <span class="text-foreground break-all">{{ service.origin }}</span>
  </div>
</template>
