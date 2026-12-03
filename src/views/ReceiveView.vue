<script setup lang="ts">
import { computed } from "vue";
import { CirclePlusIcon, ExternalLinkIcon, QrCodeIcon, ShieldCheckIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { StateAddress, useWalletStore } from "@/stores/walletStore";
import { AddressQrCodeDialog, AddressText, AddressVerifyDialog } from "@/components/address";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyButton } from "@/components/ui/copy-button";
import { QrCode } from "@/components/ui/qr-code";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { bn } from "@/common/bigNumber";
import { useFormat } from "@/composables";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { AddressState } from "@/types/internal";

const app = useAppStore();
const wallet = useWalletStore();
const format = useFormat();
const { t } = useI18n();

const isLedger = computed(() => wallet.type === "ledger");
const addresses = computed(() => wallet.filteredAddresses.slice().reverse());
const canAddNewAddress = computed(() => wallet.settings.addressFilter !== "active");

const { open: openQrCodeDialog } = useProgrammaticDialog(AddressQrCodeDialog);
const { open: openAddressVerifyDialog } = useProgrammaticDialog(AddressVerifyDialog);
const { toast } = useToast();

function setDefaultAddress(address: StateAddress) {
  if (wallet.settings.defaultChangeIndex === address.index) return;
  wallet.settings.defaultChangeIndex = address.index;
}

async function newAddress() {
  try {
    await wallet.deriveNewAddress();
  } catch (e) {
    toast({
      title: t("address.receive.newAddressError"),
      description: (e as Error)?.message ?? t("address.receive.newAddressErrorFallbackMessage")
    });
  }
}

function getFormattedErgBalance(address: StateAddress, decimals = 3): string | undefined {
  if (address.state === AddressState.Unused) return t("address.state.unused");
  const asset = address.assets?.find((a) => a.tokenId === ERG_TOKEN_ID);
  const erg = asset ? asset.confirmedAmount.plus(asset.unconfirmedAmount ?? 0) : bn(0);

  return `${format.number.decimal(erg, decimals, 1_000)} ERG`;
}

function countTokens(address: StateAddress): number {
  return address.assets.filter(
    (a) => a.tokenId !== ERG_TOKEN_ID && a.confirmedAmount.plus(a.unconfirmedAmount ?? 0).gt(0)
  ).length;
}

function openExplorer(address: string | undefined) {
  const url = new URL(`/addresses/${address}`, app.settings.explorerUrl).toString();
  window.open(url, "_blank");
}
</script>

<template>
  <div class="flex flex-col gap-4 p-4 pb-2">
    <Card class="px-4 text-sm">
      <div class="flex h-full flex-row items-center gap-4">
        <div class="flex h-full w-full flex-col justify-between">
          <CardTitle class="leading-none font-semibold tracking-tight">
            {{
              t(
                wallet.settings.avoidAddressReuse
                  ? "address.label.current"
                  : "address.label.default"
              )
            }}
          </CardTitle>
          <div data-default-address>
            <CopyButton
              :content="wallet.changeAddress?.script"
              class="text-foreground hover:bg-accent hover:text-foreground -mx-1.5 -my-1 inline w-auto rounded-md px-1.5 py-1 text-left text-sm font-normal break-all whitespace-normal [&_svg]:mb-0.5 [&_svg]:ml-1.5 [&_svg]:inline [&_svg]:size-3.5"
            >
              <AddressText :address="wallet.changeAddress?.script" />
            </CopyButton>
          </div>
        </div>

        <QrCode :data="wallet.changeAddress?.script" class="size-26 shrink-0" />
      </div>
    </Card>

    <Tabs v-model="wallet.settings.addressFilter" class="pt-4">
      <div class="flex flex-row">
        <TabsList>
          <TabsTrigger value="all">{{ t("address.filter.all") }}</TabsTrigger>
          <TabsTrigger value="active">{{ t("address.filter.active") }}</TabsTrigger>
          <TabsTrigger value="unused">{{ t("address.filter.unused") }}</TabsTrigger>
        </TabsList>

        <div class="grow"></div>
        <Button variant="ghost" size="icon" :disabled="!canAddNewAddress" @click="newAddress">
          <CirclePlusIcon />
        </Button>
      </div>
    </Tabs>
  </div>

  <ScrollArea type="scroll">
    <Transition name="slide-up" appear>
      <div class="flex flex-col gap-0 px-4 pb-4">
        <div
          v-for="address in addresses"
          :key="address.script"
          class="flex items-center justify-between gap-2 px-3 py-2"
        >
          <div class="flex items-center gap-2">
            <Button
              variant="minimal"
              size="condensed"
              class="flex h-4 items-center gap-2"
              @click="setDefaultAddress(address)"
            >
              <Checkbox
                variant="rounded"
                :model-value="wallet.settings.defaultChangeIndex === address.index"
              />
              <span class="text-foreground font-mono whitespace-nowrap">{{
                format.string.shorten(address.script, 10)
              }}</span>
              <span data-address-index class="text-muted-foreground text-xs tabular-nums">{{
                t("address.label.index", { index: address.index })
              }}</span>
            </Button>

            <div class="shrink-0 space-x-1.5 pb-1 whitespace-nowrap">
              <CopyButton :content="address.script" class="size-4 align-middle [&_svg]:size-4" />

              <TooltipProvider :delay-duration="100">
                <Tooltip>
                  <TooltipTrigger>
                    <Button
                      variant="minimal"
                      size="condensed"
                      class="size-4 align-middle"
                      @click="openExplorer(address.script)"
                    >
                      <ExternalLinkIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent class="max-w-52 hyphens-auto">
                    {{ t("common.openInExplorer") }}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <TooltipProvider :delay-duration="100">
                <Tooltip>
                  <TooltipTrigger>
                    <Button
                      variant="minimal"
                      size="condensed"
                      class="size-4 align-middle"
                      @click="openQrCodeDialog({ address })"
                    >
                      <QrCodeIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent class="max-w-52 hyphens-auto">
                    {{ t("common.showQrCode") }}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>

              <TooltipProvider :delay-duration="100" v-if="isLedger">
                <Tooltip>
                  <TooltipTrigger>
                    <Button
                      variant="minimal"
                      size="condensed"
                      class="size-4 align-middle"
                      @click="openAddressVerifyDialog({ address })"
                    >
                      <ShieldCheckIcon />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent class="max-w-52 hyphens-auto">
                    {{ t("address.receive.verifyOnLedger") }}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>
          </div>

          <div class="text-right text-xs tabular-nums">
            <HiddenAmount v-if="app.settings.hideBalances" />
            <template v-else>
              <span>{{ getFormattedErgBalance(address) }}</span>
              <span v-if="countTokens(address) > 0" class="text-muted-foreground">
                {{ " +" + countTokens(address) }}</span
              >
            </template>
          </div>
        </div>
      </div>
    </Transition>
  </ScrollArea>
</template>
