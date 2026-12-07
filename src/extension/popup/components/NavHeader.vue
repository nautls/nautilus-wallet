<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ArrowDownLeftIcon, ArrowUpRightIcon, ChartPieIcon, HistoryIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useWalletStore } from "@/stores/walletStore";
import { SwapIcon } from "@/components/asset";

const wallet = useWalletStore();
const route = useRoute();
const { t } = useI18n();

const readonly = computed(() => wallet.type === "readonly");
const navItems = computed(() => [
  { to: "/", icon: ChartPieIcon, label: t("header.nav.assets"), disabled: false },
  { to: "/history", icon: HistoryIcon, label: t("header.nav.history"), disabled: false },
  { to: "/swap", icon: SwapIcon, label: t("header.nav.swap"), disabled: readonly.value },
  { to: "/receive", icon: ArrowDownLeftIcon, label: t("header.nav.receive"), disabled: false },
  { to: "/send", icon: ArrowUpRightIcon, label: t("header.nav.send"), disabled: readonly.value }
]);

const activeIndex = computed(() =>
  navItems.value.findIndex((item) => route.matched.some((record) => record.path === item.to))
);

// on routes outside the nav (settings, about) the bar fades out in place, and it fades back in
// at the new item instead of sliding across from the one it left
const indicatorIndex = ref(Math.max(activeIndex.value, 0));
const slide = ref(true);
watch(activeIndex, (index, previous) => {
  if (index === -1) return;
  slide.value = previous !== -1;
  indicatorIndex.value = index;
});
</script>

<template>
  <nav class="bg-header relative flex flex-row items-stretch border-b px-2">
    <router-link
      v-for="(item, index) in navItems"
      :key="item.to"
      v-slot="{ href, navigate }"
      :to="item.to"
      custom
    >
      <a
        :href="href"
        :data-nav="item.to"
        :aria-current="index === activeIndex ? 'page' : undefined"
        :aria-disabled="item.disabled || undefined"
        :tabindex="item.disabled ? -1 : undefined"
        :class="[
          index === activeIndex ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          { 'pointer-events-none opacity-40': item.disabled }
        ]"
        class="focus-visible:ring-ring/60 relative flex flex-1 flex-col items-center gap-1 rounded-md pt-3.5 pb-1.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset"
        @click="navigate"
      >
        <component
          :is="item.icon"
          class="size-5.5"
          :class="index === activeIndex ? 'stroke-[1.75px]' : 'stroke-[1.25px]'"
          aria-hidden="true"
        />
        <span
          class="text-[10px] leading-none whitespace-nowrap"
          :class="{ 'font-medium': index === activeIndex }"
        >
          {{ item.label }}
        </span>
      </a>
    </router-link>
    <div class="pointer-events-none absolute inset-x-2 -bottom-px h-0.5" aria-hidden="true">
      <div
        class="ease-snap h-full px-4 duration-200 motion-reduce:transition-none"
        :class="[
          slide ? 'transition-[translate,opacity]' : 'transition-opacity',
          activeIndex === -1 ? 'opacity-0' : 'opacity-100'
        ]"
        :style="{
          width: `${100 / navItems.length}%`,
          translate: `${indicatorIndex * 100}% 0`
        }"
      >
        <div class="bg-primary size-full rounded-full" />
      </div>
    </div>
  </nav>
</template>
