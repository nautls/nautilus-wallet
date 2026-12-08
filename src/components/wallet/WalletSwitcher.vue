<script setup lang="ts">
import { computed, ref } from "vue";
import { CheckIcon, ChevronsUpDownIcon, LoaderCircleIcon, PlusIcon } from "@lucide/vue";
import { I18nT, useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { useRelayStore } from "@/stores/relayStore";
import { useWalletStore } from "@/stores/walletStore";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from "@/components/ui/command";
import { Link } from "@/components/ui/link";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { WalletItem } from "@/components/wallet";
import { MIN_RELAY_VERSION } from "@/chains/ergo/services/hergmesService";
import RelayStatusBadge from "./RelayStatusBadge.vue";
import { useDisplayedHealth } from "@/composables/useDisplayedHealth";
import { useFormat } from "@/composables/useFormat";
import { useRelayHealth } from "@/composables/useRelayHealth";
import { IDbWallet } from "@/types/database";

const wallet = useWalletStore();
const app = useAppStore();
const router = useRouter();
const { t } = useI18n();

const format = useFormat();

const current = computed(() => app.wallets.find((w) => w.id === wallet.id));

// the same address the receive view shows, so it follows the avoid address reuse setting
const address = computed(() => {
  try {
    return wallet.changeAddress.script;
  } catch {
    return undefined;
  }
});
const shortAddress = computed(() => format.string.shorten(address.value, 11));

const relayStore = useRelayStore();
const relay = useRelayHealth();
const relayShown = useDisplayedHealth(relay.health);

type RelayText = { key: string; link?: { label: string; route: string } };
const settingsLink = () => ({ label: t("header.relay.settings"), route: "wallet-settings" });

const relayText = computed((): RelayText | undefined => {
  switch (relayShown.value) {
    case "loading":
    case "reconnecting":
    case "waiting":
    case "connected":
      return { key: `header.relay.${relayShown.value}` };
    case "error":
      switch (relay.reason.value) {
        case "noRelay":
          return { key: "header.relay.noRelay", link: settingsLink() };
        case "outdated":
          return { key: "header.relay.outdated", link: settingsLink() };
        case "too_many_boxes":
          return {
            key: "header.relay.tooManyBoxes",
            link: { label: t("header.relay.optimizer"), route: "wallet-optimization" }
          };
        default:
          return { key: "header.relay.refused" };
      }
    default:
      return undefined;
  }
});

const relayParams = computed(() => ({
  version: relayStore.status?.version ?? "",
  required: MIN_RELAY_VERSION
}));

const showRelayMessage = computed(
  () =>
    relayShown.value !== "live" &&
    relayShown.value !== "loading" &&
    relayShown.value !== "connected"
);

const relayMessage = computed(() => {
  const text = relayText.value;
  return text ? t(text.key, { ...relayParams.value, link: text.link?.label ?? "" }) : "";
});

const isOpen = ref(false);
const searchTerm = ref("");
const loadingId = ref<number | false>();

const normalizedSearchTerm = computed(() => normalize(searchTerm.value));

function normalize(value?: string) {
  return value?.trim().toLocaleLowerCase() ?? "";
}

function goToAndClose(name: string) {
  goTo(name);
  closePopover();
}

function goTo(name: string) {
  if (router.currentRoute.value.name !== name) router.push({ name });
}

async function loadWallet(walletId: number) {
  setLoading(walletId);

  await wallet.load(walletId);
  goTo("assets");

  setLoading(false);
  closePopover();
}

function setLoading(id: number | false) {
  loadingId.value = id;
}

function closePopover() {
  isOpen.value = false;
}
</script>
<template>
  <!-- the copy button can't be nested in the trigger, so it's laid over a placeholder there -->
  <div class="relative">
    <Popover v-model:open="isOpen">
      <PopoverTrigger as-child>
        <Button
          variant="ghost"
          role="combobox"
          :aria-expanded="isOpen"
          class="h-12 w-48 justify-between gap-1 bg-transparent px-2"
        >
          <WalletItem v-if="current" :wallet="current">
            <template v-if="address" #subtitle>
              <span class="invisible" aria-hidden="true">{{ shortAddress }}</span>
            </template>
            <template #badge>
              <RelayStatusBadge
                :health="relayShown"
                :label="relayMessage"
                class="absolute -right-0.5 -bottom-0.5"
              />
            </template>
          </WalletItem>
          <ChevronsUpDownIcon class="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent class="w-52.5 p-0" align="start">
        <Command
          v-model:search-term="searchTerm"
          class="max-h-125"
          reset-search-term-on-blur
          :filter-function="
            (wallets: IDbWallet[]) =>
              wallets.filter((w) => normalize(w.name).includes(normalizedSearchTerm))
          "
        >
          <div
            v-if="showRelayMessage"
            data-relay-message
            class="text-muted-foreground flex items-start gap-2 border-b px-3 py-2 text-xs"
          >
            <RelayStatusBadge
              :health="relayShown"
              :label="relayMessage"
              class="mt-1 shrink-0 ring-0"
              aria-hidden="true"
            />
            <I18nT v-if="relayText" :keypath="relayText.key" tag="span" scope="global">
              <template #link>
                <Link
                  v-if="relayText.link"
                  data-relay-link
                  class="text-foreground"
                  :href="router.resolve({ name: relayText.link.route }).href"
                  @click.prevent="goToAndClose(relayText.link.route)"
                  >{{ relayText.link.label }}</Link
                >
              </template>
              <template #version>{{ relayParams.version }}</template>
              <template #required>{{ relayParams.required }}</template>
            </I18nT>
          </div>
          <CommandInput :placeholder="t('common.search')" />
          <CommandEmpty>{{ t("header.menu.noWalletsFound") }}</CommandEmpty>
          <CommandList>
            <CommandGroup>
              <CommandItem
                v-for="w in app.wallets"
                :key="w.id"
                class="gap-2"
                :value="w"
                @select="loadWallet(w.id)"
              >
                <WalletItem v-if="current" :wallet="w" concise />

                <div class="h-4 w-4 transition-all duration-700">
                  <LoaderCircleIcon v-if="loadingId === w.id" class="h-full w-full animate-spin" />
                  <CheckIcon v-else-if="current?.id === w.id" class="h-full w-full" />
                </div>
              </CommandItem>
            </CommandGroup>
          </CommandList>

          <CommandSeparator />

          <CommandList>
            <CommandGroup>
              <CommandItem
                class="gap-2"
                value="add-wallet"
                @select.prevent="goToAndClose('add-wallet')"
                v-once
              >
                <PlusIcon class="size-4 shrink-0" />
                {{ t("header.menu.newWallet") }}
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
    <div v-if="address" data-header-address class="absolute top-6.25 left-11.25 flex">
      <CopyButton
        :content="address"
        :icon="false"
        class="text-muted-foreground hover:bg-accent hover:text-foreground -mx-1 rounded-sm px-1 text-xs leading-tight font-normal"
      >
        {{ shortAddress }}
      </CopyButton>
    </div>
  </div>
</template>
