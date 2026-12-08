<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { useWalletStore } from "@/stores/walletStore";
import NautilusLogo from "@/components/NautilusLogo.vue";
import { Toaster } from "@/components/ui/toast";
import { WalletItem } from "@/components/wallet";

const app = useAppStore();
const wallet = useWalletStore();
const route = useRoute();

const currentWalletItem = computed(() => app.wallets.find((w) => w.id === wallet.id));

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
    class="group/app bg-background fixed inset-0 flex min-w-90 flex-col overflow-hidden text-sm md:mx-auto md:w-4/12 md:shadow-lg"
    :data-scrolled="scrolled || undefined"
    @scroll.capture.passive="onScroll"
  >
    <div
      data-app-header
      class="bg-background flex h-16 shrink-0 flex-row items-center gap-4 px-4"
      :class="$route.meta.fullPage ? 'justify-center' : 'justify-between'"
    >
      <WalletItem
        v-if="!$route.meta.fullPage && currentWalletItem"
        :wallet="currentWalletItem"
        class="w-auto min-w-0"
      />
      <NautilusLogo class="shrink-0" />
    </div>

    <router-view />
  </div>

  <Toaster />
</template>
