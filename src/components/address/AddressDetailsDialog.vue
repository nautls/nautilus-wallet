<script setup lang="ts">
import { computed, ref } from "vue";
import { ExternalLinkIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { StateAddress } from "@/stores/walletStore";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle
} from "@/components/ui/drawer";
import { QrCode } from "@/components/ui/qr-code";
import { DERIVATION_PATH } from "@/constants/ergo";
import CopyableAddress from "./CopyableAddress.vue";

const props = defineProps<{ address: StateAddress }>();
const emit = defineEmits(["close"]);

const app = useAppStore();
const { t } = useI18n();

const opened = ref(true);
const path = computed(() => `${DERIVATION_PATH}/${props.address.index}`);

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
        <QrCode :data="address.script" class="size-48 shrink-0 grow-0 p-3" />
        <CopyableAddress :address="address.script" />
        <p class="text-muted-foreground -mt-1.5 text-xs">
          <span class="sr-only">{{ t("address.label.path") }}</span>
          <span data-derivation-path class="tabular-nums">{{ path }}</span>
        </p>
      </div>

      <DrawerFooter class="pt-0">
        <Button data-open-explorer variant="outline" @click="openExplorer">
          {{ t("common.openInExplorer") }}
          <ExternalLinkIcon />
        </Button>
      </DrawerFooter>
    </DrawerContent>
  </Drawer>
</template>
