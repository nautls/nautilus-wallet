<script setup lang="ts">
import { computed } from "vue";
import { HistoryIcon, HouseIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

const route = useRoute();
const { t } = useI18n();

const navItems = computed(() => [
  { to: "/", icon: HouseIcon, label: t("header.nav.home") },
  { to: "/history", icon: HistoryIcon, label: t("header.nav.history") }
]);

const activeIndex = computed(() =>
  navItems.value.findIndex((item) => route.matched.some((record) => record.path === item.to))
);
</script>

<template>
  <nav class="bg-muted/60 relative flex h-9 shrink-0 flex-row items-center rounded-lg p-0.75">
    <div
      class="bg-background dark:border-input dark:bg-input/30 ease-snap absolute top-0.75 left-0.75 h-7.5 w-9 rounded-md border border-transparent shadow-xs transition-[translate,opacity] duration-200 motion-reduce:transition-none"
      :class="activeIndex === -1 ? 'opacity-0' : 'opacity-100'"
      :style="{ translate: `${Math.max(activeIndex, 0) * 100}% 0` }"
      aria-hidden="true"
    />
    <TooltipProvider :delay-duration="300">
      <Tooltip v-for="(item, index) in navItems" :key="item.to">
        <router-link v-slot="{ href, navigate }" :to="item.to" custom>
          <TooltipTrigger as-child>
            <a
              :href="href"
              :data-nav="item.to"
              :aria-label="item.label"
              :aria-current="index === activeIndex ? 'page' : undefined"
              :class="
                index === activeIndex
                  ? 'text-brass-text'
                  : 'text-muted-foreground/80 hover:text-foreground'
              "
              class="focus-visible:ring-ring/50 relative flex h-7.5 w-9 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-3"
              @click="navigate"
            >
              <component :is="item.icon" class="size-4.5 stroke-[1.5px]" aria-hidden="true" />
            </a>
          </TooltipTrigger>
        </router-link>
        <TooltipContent side="bottom" align="end" :collision-padding="8">
          {{ item.label }}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </nav>
</template>
