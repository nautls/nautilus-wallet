<script setup lang="ts">
import { computed, ref } from "vue";
import { ExternalLinkIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { StateAddress, useWalletStore } from "@/stores/walletStore";
import { AssetIcon } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle
} from "@/components/ui/drawer";
import { QrCode } from "@/components/ui/qr-code";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { isErg } from "@/common/utils";
import { useFormat } from "@/composables";
import { type AddressAsset, useAddressAssets } from "@/composables/useAddressAssets";
import { DERIVATION_PATH } from "@/constants/ergo";
import CopyableAddress from "./CopyableAddress.vue";

const props = defineProps<{ address: StateAddress }>();
const emit = defineEmits(["close"]);

const app = useAppStore();
const assetsStore = useAssetsStore();
const wallet = useWalletStore();
const format = useFormat();
const { assetsOf, formatValue } = useAddressAssets();
const { t } = useI18n();

const opened = ref(true);
const path = computed(() => `${DERIVATION_PATH}/${props.address.index}`);
const assets = computed(() =>
  assetsOf(wallet.addresses.find((a) => a.script === props.address.script) ?? props.address)
);

function hasValue(asset: AddressAsset): boolean {
  if (!assetsStore.pricesLoaded || asset.value.isZero()) return false;
  // without a fiat rate, ERG's value is its own amount
  return assetsStore.ergPrice > 0 || !isErg(asset.tokenId);
}

function openExplorer() {
  const url = new URL(`/addresses/${props.address.script}`, app.settings.explorerUrl).toString();
  window.open(url, "_blank");
}

function focusContent(event: Event) {
  event.preventDefault();
  (event.target as HTMLElement).focus();
}

function handleOpenUpdates(open: boolean) {
  if (!open) emit("close");
}

function setOpened(open: boolean) {
  opened.value = open;
}

defineExpose({ open: () => setOpened(true), close: () => setOpened(false) });
</script>

<template>
  <Drawer v-model:open="opened" @update:open="handleOpenUpdates">
    <DrawerContent :aria-describedby="undefined" @open-auto-focus="focusContent">
      <DrawerHeader>
        <DrawerTitle>{{ t("address.details") }}</DrawerTitle>
      </DrawerHeader>

      <div class="flex flex-col items-center gap-2">
        <QrCode :data="address.script" class="size-36 shrink-0 grow-0 p-3" />
        <CopyableAddress :address="address.script" />
        <p class="text-muted-foreground -mt-1.5 text-xs">
          <span class="sr-only">{{ t("address.label.path") }}</span>
          <span data-derivation-path class="tabular-nums">{{ path }}</span>
        </p>
      </div>

      <ScrollArea v-if="assets.length > 0" type="auto" class="-mx-3 flex flex-col">
        <ul
          data-address-assets
          class="flex max-h-[min(11rem,24vh)] flex-col px-3"
          :aria-label="t('address.assets')"
        >
          <li
            v-for="asset in assets"
            :key="asset.tokenId"
            data-address-asset
            class="flex min-h-11 items-center gap-3 text-sm"
          >
            <AssetIcon
              class="size-8 shrink-0 rounded-full"
              :token-id="asset.tokenId"
              :type="asset.metadata?.type"
              aria-hidden="true"
            />
            <span class="min-w-0 grow truncate">{{ format.asset.name(asset) }}</span>
            <span class="flex shrink-0 flex-col items-end whitespace-nowrap tabular-nums">
              <HiddenAmount v-if="app.settings.hideBalances" />
              <template v-else-if="!asset.metadata">
                <Skeleton class="h-4 w-16" />
                <span class="sr-only">{{ t("asset.loadingBalance") }}</span>
              </template>
              <template v-else>
                <span>{{ format.number.decimal(asset.balance) }}</span>
                <span v-if="hasValue(asset)" class="text-muted-foreground text-xs">{{
                  formatValue(asset.value)
                }}</span>
              </template>
            </span>
          </li>
        </ul>
      </ScrollArea>

      <DrawerFooter class="pt-0">
        <Button data-open-explorer variant="outline" @click="openExplorer">
          {{ t("common.openInExplorer") }}
          <ExternalLinkIcon />
        </Button>
      </DrawerFooter>
    </DrawerContent>
  </Drawer>
</template>
