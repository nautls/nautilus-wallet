<script setup lang="ts">
import { computed, ref } from "vue";
import {
  CircleCheckIcon,
  CirclePlusIcon,
  EllipsisVerticalIcon,
  ExternalLinkIcon,
  QrCodeIcon,
  ShieldCheckIcon
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { rankAssets, StateAddress, useWalletStore } from "@/stores/walletStore";
import { AddressDetailsDialog, AddressVerifyDialog, CopyableAddress } from "@/components/address";
import { AssetIconStack } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@/components/ui/dropdown-menu";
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

const ADDRESS_LENGTH = 13;

const app = useAppStore();
const assetsStore = useAssetsStore();
const wallet = useWalletStore();
const format = useFormat();
const { t } = useI18n();

/** Index of the address whose menu is open. */
const openMenu = ref<number>();

const isLedger = computed(() => wallet.type === "ledger");
const addresses = computed(() => wallet.filteredAddresses.slice().reverse());
const canAddNewAddress = computed(() => wallet.settings.addressFilter !== "active");

const { open: openDetailsDialog } = useProgrammaticDialog(AddressDetailsDialog);
const { open: openVerifyDialog } = useProgrammaticDialog(AddressVerifyDialog);
const { toast } = useToast();

function isDefault(address: StateAddress): boolean {
  return wallet.settings.defaultChangeIndex === address.index;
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

function getFormattedErgBalance(address: StateAddress, decimals = 3): string {
  const asset = address.assets?.find((a) => a.tokenId === ERG_TOKEN_ID);
  const erg = asset ? asset.confirmedAmount.plus(asset.unconfirmedAmount ?? 0) : bn(0);

  return `${format.number.decimal(erg, decimals, 1_000)} ERG`;
}

function getTokens(address: StateAddress) {
  return address.assets
    .filter(
      (a) =>
        a.tokenId !== ERG_TOKEN_ID &&
        !assetsStore.blacklist.includes(a.tokenId) &&
        a.confirmedAmount.plus(a.unconfirmedAmount ?? 0).gt(0)
    )
    .sort(
      rankAssets((a) =>
        a.confirmedAmount.plus(a.unconfirmedAmount ?? 0).times(assetsStore.ergRate(a.tokenId))
      )
    );
}

function openExplorer(address: StateAddress) {
  const url = new URL(`/addresses/${address.script}`, app.settings.explorerUrl).toString();
  window.open(url, "_blank");
}
</script>

<template>
  <ScrollArea type="scroll">
    <div class="flex flex-col gap-4 p-4">
      <div class="flex flex-col items-center gap-2 text-center">
        <QrCode :data="wallet.changeAddress?.script" class="size-36 shrink-0 grow-0 p-3" />

        <CopyableAddress data-default-address :address="wallet.changeAddress?.script">
          <h2 class="text-muted-foreground mt-1 text-xs">
            {{
              t(
                wallet.settings.avoidAddressReuse
                  ? "address.label.current"
                  : "address.label.default"
              )
            }}
          </h2>
        </CopyableAddress>

        <Button
          v-if="isLedger"
          data-verify-default-address
          variant="outline"
          size="sm"
          class="mt-1"
          @click="openVerifyDialog({ address: wallet.changeAddress })"
        >
          <ShieldCheckIcon />
          {{ t("address.receive.verifyOnLedger") }}
        </Button>
      </div>

      <Tabs v-model="wallet.settings.addressFilter">
        <div class="flex flex-row">
          <TabsList>
            <TabsTrigger value="all">{{ t("address.filter.all") }}</TabsTrigger>
            <TabsTrigger value="active">{{ t("address.filter.active") }}</TabsTrigger>
            <TabsTrigger value="unused">{{ t("address.filter.unused") }}</TabsTrigger>
          </TabsList>

          <div class="grow"></div>
          <Button
            data-new-address
            variant="ghost"
            size="icon"
            :disabled="!canAddNewAddress"
            :aria-label="t('address.receive.newAddress')"
            @click="newAddress"
          >
            <CirclePlusIcon />
          </Button>
        </div>
      </Tabs>

      <Transition name="slide-up" appear>
        <div class="-mt-2 flex flex-col">
          <div
            v-for="address in addresses"
            :key="address.script"
            data-address-row
            class="hover:bg-accent dark:hover:bg-accent/50 relative flex h-13.5 items-center gap-3 rounded-md px-2 transition-colors"
          >
            <div class="relative shrink-0">
              <span
                data-address-index
                class="flex size-8 items-center justify-center rounded-full text-xs font-medium tabular-nums"
                :class="
                  isDefault(address)
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                "
                >{{ t("address.label.index", { index: address.index }) }}</span
              >
              <TooltipProvider v-if="isDefault(address)" :delay-duration="100">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <span
                      data-default-badge
                      class="bg-background absolute -right-1 -bottom-1 z-1 rounded-full p-px"
                    >
                      <CircleCheckIcon class="text-muted-foreground size-3.5" aria-hidden="true" />
                      <span class="sr-only">{{ t("address.receive.default") }}</span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{{ t("address.receive.default") }}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>

            <div class="flex grow items-center gap-1">
              <!-- stretched over the whole row -->
              <Button
                data-address
                variant="minimal"
                size="condensed"
                class="text-foreground after:ring-ring/50 font-mono text-[13px] leading-5 font-normal after:absolute after:inset-0 after:rounded-md focus-visible:ring-0 focus-visible:after:ring-3"
                aria-haspopup="dialog"
                @click="openDetailsDialog({ address })"
              >
                {{ format.string.shorten(address.script, ADDRESS_LENGTH) }}
              </Button>
              <CopyButton
                data-copy-address
                disable-hoverable-tooltip
                size="icon-xs"
                class="hover:bg-foreground/10 relative [&_svg]:size-3.5"
                :content="address.script"
              />
              <TooltipProvider :delay-duration="100">
                <Tooltip :disabled="openMenu === address.index" disable-hoverable-content>
                  <!-- around the whole menu, as a trigger shared with the tooltip would leave the menu unanchored -->
                  <TooltipTrigger as-child>
                    <span class="relative -ml-1 inline-flex">
                      <DropdownMenu
                        :modal="false"
                        @update:open="(open) => (openMenu = open ? address.index : undefined)"
                      >
                        <DropdownMenuTrigger as-child>
                          <Button
                            data-address-menu
                            variant="minimal"
                            size="icon-xs"
                            class="hover:bg-foreground/10 aria-expanded:bg-foreground/10 aria-expanded:text-foreground [&_svg]:size-3.5"
                            :aria-label="t('address.receive.options')"
                          >
                            <EllipsisVerticalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuItem
                            v-if="!isDefault(address)"
                            data-set-default
                            @select="wallet.settings.defaultChangeIndex = address.index"
                          >
                            <CircleCheckIcon />
                            {{ t("address.receive.setAsDefault") }}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            data-show-qr-code
                            @select="openDetailsDialog({ address })"
                          >
                            <QrCodeIcon />
                            {{ t("common.showQrCode") }}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            v-if="isLedger"
                            data-verify-address
                            @select="openVerifyDialog({ address })"
                          >
                            <ShieldCheckIcon />
                            {{ t("address.receive.verifyOnLedger") }}
                          </DropdownMenuItem>
                          <DropdownMenuItem data-open-explorer @select="openExplorer(address)">
                            <ExternalLinkIcon />
                            {{ t("common.openInExplorer") }}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{{ t("address.receive.options") }}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            </div>

            <div
              data-address-balance
              class="flex shrink-0 flex-col items-end gap-0.5 text-[13px] whitespace-nowrap tabular-nums"
            >
              <span
                v-if="address.state === AddressState.Unused"
                class="text-muted-foreground text-xs"
                >{{ t("address.state.unused") }}</span
              >
              <HiddenAmount v-else-if="app.settings.hideBalances" />
              <template v-else>
                <span class="leading-5">{{ getFormattedErgBalance(address) }}</span>
                <AssetIconStack class="text-[11px] leading-4" :assets="getTokens(address)" />
              </template>
            </div>
          </div>
        </div>
      </Transition>
    </div>
  </ScrollArea>
</template>
