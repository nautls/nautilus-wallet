<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { ArrowDownLeftIcon, ArrowUpRightIcon, ChartPieIcon, ClockIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useWalletStore } from "@/stores/walletStore";
import { SwapIcon } from "@/components/asset";

const EXPAND_DELAY_MS = 250;

const wallet = useWalletStore();
const route = useRoute();
const { t } = useI18n();

const readonly = computed(() => wallet.type === "readonly");
const navItems = computed(() => [
  { to: "/", icon: ChartPieIcon, label: t("header.nav.assets"), disabled: false },
  { to: "/history", icon: ClockIcon, label: t("header.nav.history"), disabled: false },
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

// labels show under every icon at once after the pointer rests on the bar; the delay keeps a
// pass across the bar on the way to the content from showing them
const expanded = ref(false);
let expandTimer: ReturnType<typeof setTimeout> | undefined;

function expand(delay = EXPAND_DELAY_MS) {
  if (expanded.value || expandTimer) return;
  expandTimer = setTimeout(() => {
    expandTimer = undefined;
    expanded.value = true;
  }, delay);
}

function collapse() {
  clearTimeout(expandTimer);
  expandTimer = undefined;
  expanded.value = false;
}

onScopeDispose(() => clearTimeout(expandTimer));
</script>

<template>
  <nav
    class="bg-header relative flex flex-row items-stretch border-b px-2"
    @pointermove="(e: PointerEvent) => e.pointerType === 'mouse' && expand()"
    @pointerleave="collapse"
    @focusin="(e: FocusEvent) => (e.target as HTMLElement).matches(':focus-visible') && expand(0)"
    @focusout="
      (e: FocusEvent) =>
        !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null) && collapse()
    "
  >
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
        class="focus-visible:ring-ring/60 relative flex grow justify-center rounded-md py-3.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset"
        @click="navigate"
      >
        <component
          :is="item.icon"
          class="ease-snap size-5.5 transition-[translate] duration-200 motion-reduce:transition-none"
          :class="[
            index === activeIndex ? 'stroke-[1.75px]' : 'stroke-[1.25px]',
            { '-translate-y-1.5': expanded }
          ]"
          aria-hidden="true"
        />
        <span class="sr-only">{{ item.label }}</span>
        <span
          class="ease-snap absolute top-8.5 left-1/2 -translate-x-1/2 text-[10px] leading-none whitespace-nowrap transition-[opacity,translate] duration-200 motion-reduce:transition-none"
          :class="[
            expanded ? 'translate-y-0 opacity-100' : 'translate-y-1 opacity-0',
            { 'font-medium': index === activeIndex }
          ]"
          aria-hidden="true"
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
