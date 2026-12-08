<script setup lang="ts">
import { computed } from "vue";
import { ChevronLeftIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import type { RouteLocationRaw } from "vue-router";
import { Button } from "@/components/ui/button";

const { t } = useI18n();

const props = defineProps<{ title: string; parent?: { label: string; to: RouteLocationRaw } }>();

const parent = computed(
  () => props.parent ?? { label: t("header.nav.home"), to: { name: "assets" } }
);
</script>

<template>
  <Teleport to="[data-app-subheader]" defer>
    <div class="flex flex-row items-center gap-1 px-2 pb-1">
      <Button as-child variant="ghost" size="icon-sm" class="text-muted-foreground">
        <router-link
          data-back-link
          :to="parent.to"
          :aria-label="t('common.backTo', { page: parent.label })"
        >
          <ChevronLeftIcon class="size-5!" aria-hidden="true" />
        </router-link>
      </Button>
      <h1 class="truncate text-base font-semibold">{{ title }}</h1>
    </div>
  </Teleport>
</template>
