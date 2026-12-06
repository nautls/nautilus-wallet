<script setup lang="ts">
import { computed } from "vue";
import { ChevronRightIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import type { RouteLocationRaw } from "vue-router";

const { t } = useI18n();

const props = defineProps<{ title: string; parent?: { label: string; to: RouteLocationRaw } }>();

const parent = computed(
  () => props.parent ?? { label: t("header.nav.assets"), to: { name: "assets" } }
);
</script>

<template>
  <nav :aria-label="t('common.breadcrumb')" class="shrink-0 px-4 pt-3">
    <ol class="text-muted-foreground flex flex-row items-center gap-1 text-sm">
      <li>
        <router-link
          data-breadcrumb-parent
          :to="parent.to"
          class="hover:text-foreground focus-visible:ring-ring/60 rounded-sm transition-colors outline-none focus-visible:ring-2"
        >
          {{ parent.label }}
        </router-link>
      </li>
      <li aria-hidden="true"><ChevronRightIcon class="size-3.5" /></li>
      <li aria-current="page" class="text-foreground font-medium">{{ title }}</li>
    </ol>
  </nav>
</template>
