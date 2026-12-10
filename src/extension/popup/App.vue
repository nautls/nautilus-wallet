<script setup lang="ts">
import { ref, watch } from "vue";
import { ChevronLeftIcon } from "@lucide/vue";
import { useRoute } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { Button } from "@/components/ui/button";
import Toaster from "@/components/ui/toast/Toaster.vue";
import { WalletSwitcher } from "@/components/wallet";
import DonationCelebration from "@/components/DonationCelebration.vue";
import { isPopup } from "@/common/browser";
import AppMenu from "./components/AppMenu.vue";
import NavHeader from "./components/NavHeader.vue";

const app = useAppStore();
const route = useRoute();

// scroll events don't bubble, so they're caught on the way down from whichever view is scrolling
const scrolled = ref(false);
function onScroll(event: Event) {
  if (event.target instanceof HTMLElement) scrolled.value = event.target.scrollTop > 0;
}

watch(
  () => route.path,
  () => (scrolled.value = false)
);
</script>

<template>
  <div
    class="group/app bg-background fixed inset-0 flex min-w-90 flex-col overflow-hidden md:mx-auto md:w-4/12 md:shadow-lg"
    :class="{ 'min-h-150 max-w-90': isPopup() }"
    @scroll.capture.passive="onScroll"
  >
    <template v-if="$route.meta.fullPage">
      <div v-if="app.viewTitle" class="flex w-full flex-row items-center p-4 pb-0">
        <Button class="z-10" variant="ghost" size="icon" @click="$router.back">
          <ChevronLeftIcon />
        </Button>

        <div class="-ml-9 flex w-full flex-col text-center">
          <div class="text-lg leading-tight font-semibold tracking-tight">
            {{ app.viewTitle }}
          </div>
        </div>
      </div>
    </template>
    <div
      v-else
      data-app-header
      class="bg-background relative z-10 flex-initial after:pointer-events-none after:absolute after:inset-0 after:opacity-0 after:shadow-sm after:transition-opacity after:duration-200 group-has-[[data-asset-tabs][data-shadow]]/app:after:opacity-0! group-has-[[data-tx-group]]/app:after:opacity-0! data-shadow:after:opacity-100 dark:after:shadow-[0_1px_0_var(--border),0_4px_12px_-2px_rgb(0_0_0/0.6)]"
      :data-shadow="scrolled || undefined"
    >
      <div class="flex flex-row items-center justify-between gap-4 py-2 pr-4 pl-2">
        <WalletSwitcher />
        <div class="flex items-center gap-1">
          <NavHeader />
          <AppMenu />
        </div>
      </div>
      <div data-app-subheader class="bg-background" />
    </div>

    <div
      data-app-page
      :data-slides-over="$route.meta.slidesOver ? '' : undefined"
      class="bg-background flex min-h-0 flex-1 flex-col"
    >
      <router-view />
    </div>

    <DonationCelebration />
  </div>

  <Toaster />
</template>
