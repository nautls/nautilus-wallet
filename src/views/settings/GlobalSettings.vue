<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from "vue";
import type { Status } from "@hergmes/sdk";
import { Maybe, useRegle } from "@regle/core";
import { required, withAsync, withMessage } from "@regle/rules";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  Loader2Icon,
  MoonIcon,
  SunIcon,
  SunMoonIcon,
  TriangleAlertIcon
} from "@lucide/vue";
import { Locale, useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from "@/components/ui/command";
import { FormField } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { coinGeckoService } from "@/chains/ergo/services/coinGeckoService";
import {
  getRelayStatus,
  isSupportedRelayVersion,
  MIN_RELAY_VERSION,
  RELAY_STATUS_TIMEOUT
} from "@/chains/ergo/services/hergmesService";
import { MAINNET } from "@/constants/ergo";
import { TransportType } from "@/common/ledger";
import { isListedRelay } from "@/common/relays";
import { cn } from "@/common/utils";
import { LANGUAGE_LABELS, setLocale, SUPPORTED_LOCALES } from "@/i18n";
import { validUrl } from "@/validators";
import MasterPasswordSettings from "./MasterPasswordSettings.vue";
import RelayPicker from "./RelayPicker.vue";
import UnlockSessionSettings from "./UnlockSessionSettings.vue";

const app = useAppStore();
const { t } = useI18n();

const localeState = reactive({
  available: SUPPORTED_LOCALES,
  isPopoverOpen: false
});

const currencyState = reactive({
  available: [app.settings.conversionCurrency ?? "usd"],
  isPopoverOpen: false,
  loading: true
});

const colorModes = computed(() => [
  { value: "auto", icon: SunMoonIcon, label: t("settings.global.colorModeAuto") },
  { value: "light", icon: SunIcon, label: t("settings.global.colorModeLight") },
  { value: "dark", icon: MoonIcon, label: t("settings.global.colorModeDark") }
]);

const ledgerTransportsState = reactive({
  available: ["webusb", "webhid"] as const,
  isPopoverOpen: false
});

const transportsDisplayName = new Map([
  ["webusb", "WebUSB"],
  ["webhid", "WebHID"]
]);

const explorerUrl = ref(app.settings.explorerUrl);
const relayUrl = ref(app.settings.relayUrl);
const ipfsGateway = ref(app.settings.ipfsGateway);
const nameServiceUrl = ref(app.settings.nameServiceUrl);

const nsfwBlacklist = computedBlacklist("nsfw");
const scamBlacklist = computedBlacklist("scam");
const currentLocale = computed(() =>
  app.settings.locale === "auto"
    ? t("settings.systemDefault")
    : LANGUAGE_LABELS.get(app.settings.locale)
);

onMounted(async () => {
  currencyState.loading = true;

  const newCurrencies = await coinGeckoService.getSupportedCurrencyConversion();
  if (newCurrencies.length) {
    currencyState.available = newCurrencies;
  }

  currencyState.loading = false;
});

// a value edited while its validation ran is saved by its own validation, if it passes
watch(explorerUrl, async (url) => {
  const { valid } = await r$.explorerUrl.$validate();
  if (valid && url === explorerUrl.value) app.settings.explorerUrl = url;
});

watch(relayUrl, async (url) => {
  const { valid } = await r$.relayUrl.$validate();
  if (!valid || url !== relayUrl.value) return;

  app.settings.relayUrl = url;
  if (!isListedRelay(url, app.settings.customRelays)) {
    app.settings.customRelays = [...app.settings.customRelays, url];
  }
});

watch(ipfsGateway, async (url) => {
  const { valid } = await r$.ipfsGateway.$validate();
  if (valid && url === ipfsGateway.value) app.settings.ipfsGateway = url;
});

watch(nameServiceUrl, async (url) => {
  const { valid } = await r$.nameServiceUrl.$validate();
  if (valid && url === nameServiceUrl.value) app.settings.nameServiceUrl = url;
});

function selectCurrency(currency: string) {
  currencyState.isPopoverOpen = false;
  app.settings.conversionCurrency = currency;
}

async function selectLocale(locale: Locale | "auto") {
  localeState.isPopoverOpen = false;

  app.settings.locale = locale;
  setLocale(locale);
}

function selectLedgerTransport(transport: TransportType) {
  ledgerTransportsState.isPopoverOpen = false;
  app.settings.ledger.transport = transport;
}

function computedBlacklist(list: string) {
  return computed<boolean>({
    get: () => app.settings.blacklistedTokensLists.includes(list),
    set: (value) => {
      if (value) {
        app.settings.blacklistedTokensLists.push(list);
      } else {
        const index = app.settings.blacklistedTokensLists.indexOf(list);
        if (index !== -1) {
          app.settings.blacklistedTokensLists.splice(index, 1);
        }
      }
    }
  });
}

// the relay rules of one validation share its status request
let pendingStatus: { url: string; status: Promise<Status | undefined> } | undefined;
const lastStatus = ref<{ url: string; status?: Status }>();
const relayStarting = computed(
  () => lastStatus.value?.url === relayUrl.value && lastStatus.value.status?.ready === false
);

function relayStatus(url: string): Promise<Status | undefined> {
  if (pendingStatus?.url !== url) {
    const status = getRelayStatus(url, AbortSignal.timeout(RELAY_STATUS_TIMEOUT))
      .catch(() => undefined)
      .then((status) => {
        lastStatus.value = { url, status };
        return status;
      })
      .finally(() => {
        if (pendingStatus?.status === status) pendingStatus = undefined;
      });
    pendingStatus = { url, status };
  }

  return pendingStatus.status;
}

const { r$ } = useRegle(
  { explorerUrl, relayUrl, ipfsGateway, nameServiceUrl },
  {
    explorerUrl: {
      required: withMessage(required, () => t("settings.global.requiredExplorer")),
      validUrl
    },
    relayUrl: {
      required: withMessage(required, () => t("settings.global.requiredRelay")),
      validUrl,
      reachable: withMessage(
        withAsync(async (url: Maybe<string>) => !url || !!(await relayStatus(url))),
        () => t("settings.global.unreachableRelay")
      ),
      network: withMessage(
        withAsync(async (url: Maybe<string>) => {
          const status = url && (await relayStatus(url));
          return !status || status.network === (MAINNET ? "mainnet" : "testnet");
        }),
        () => t("settings.global.wrongServerNetwork")
      ),
      version: withMessage(
        withAsync(async (url: Maybe<string>) => {
          const status = url && (await relayStatus(url));
          return !status || isSupportedRelayVersion(status.version);
        }),
        () => t("settings.global.unsupportedRelayVersion", { version: MIN_RELAY_VERSION })
      )
    },
    ipfsGateway: {
      required: withMessage(required, () => t("settings.global.requiredIpfs")),
      validUrl
    },
    nameServiceUrl: {
      required: withMessage(required, () => t("settings.global.requiredNameService")),
      validUrl
    }
  },
  { autoDirty: false }
);
</script>

<template>
  <div class="space-y-4">
    <Card>
      <CardHeader>
        <CardTitle>{{ t("settings.global.languageAndRegion") }}</CardTitle>
        <CardDescription>{{ t("settings.global.languageAndRegionDesc") }}</CardDescription>
      </CardHeader>

      <CardContent class="grid grid-cols-[auto_1fr] items-center gap-4">
        <div class="contents">
          <Label>{{ t("settings.global.language") }}</Label>
          <Popover v-model:open="localeState.isPopoverOpen">
            <PopoverTrigger as-child>
              <Button variant="outline" class="w-full">
                <span class="min-w-0 grow truncate text-left">{{ currentLocale }}</span>
                <ChevronsUpDownIcon class="size-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>

            <PopoverContent class="w-(--reka-popover-trigger-width) p-0">
              <Command reset-search-term-on-blur>
                <CommandInput :placeholder="t('common.search')" />
                <CommandList class="max-h-50">
                  <CommandGroup>
                    <CommandItem
                      value="auto"
                      class="justify-between gap-2 whitespace-nowrap"
                      @select="selectLocale('auto')"
                    >
                      <div class="font-medium">{{ t("settings.systemDefault") }}</div>

                      <CheckIcon
                        :class="
                          cn(
                            'mr-2 h-4 w-4',
                            app.settings.locale === 'auto' ? 'opacity-100' : 'opacity-0'
                          )
                        "
                      />
                    </CommandItem>
                  </CommandGroup>

                  <CommandSeparator />

                  <CommandGroup>
                    <CommandItem
                      v-for="lang in localeState.available"
                      :key="lang"
                      class="justify-between gap-2"
                      :value="lang"
                      @select="selectLocale(lang)"
                    >
                      <div>{{ LANGUAGE_LABELS.get(lang) }}</div>

                      <CheckIcon
                        :class="
                          cn(
                            'mr-2 h-4 w-4',
                            lang === app.settings.locale ? 'opacity-100' : 'opacity-0'
                          )
                        "
                      />
                    </CommandItem>
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>

        <div class="contents">
          <Label>{{ t("settings.global.currency") }}</Label>
          <Popover v-model:open="currencyState.isPopoverOpen">
            <PopoverTrigger as-child>
              <Button :disabled="currencyState.loading" variant="outline" class="w-full">
                <span class="grow text-left uppercase">{{ app.settings.conversionCurrency }}</span>

                <Loader2Icon
                  v-if="currencyState.loading"
                  class="size-4 shrink-0 animate-spin opacity-50"
                />
                <ChevronsUpDownIcon v-else class="size-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>

            <PopoverContent class="w-(--reka-popover-trigger-width) p-0">
              <Command reset-search-term-on-blur>
                <CommandInput :placeholder="t('common.search')" />
                <CommandEmpty>{{ t("settings.global.noCurrenciesFound") }}</CommandEmpty>
                <CommandList class="max-h-[200px]">
                  <CommandGroup>
                    <CommandItem
                      v-for="currency in currencyState.available"
                      :key="currency"
                      class="justify-between gap-2"
                      :value="currency"
                      @select="selectCurrency(currency)"
                    >
                      <div class="uppercase">{{ currency }}</div>

                      <CheckIcon
                        :class="
                          cn(
                            'mr-2 h-4 w-4',
                            currency === app.settings.conversionCurrency
                              ? 'opacity-100'
                              : 'opacity-0'
                          )
                        "
                      />
                    </CommandItem>
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>{{ t("settings.global.colorMode") }}</CardTitle>
        <CardDescription>{{ t("settings.global.colorModeDesc") }}</CardDescription>
      </CardHeader>

      <CardContent>
        <Tabs v-model="app.settings.colorMode">
          <TabsList class="flex w-full">
            <TabsTrigger
              v-for="mode in colorModes"
              :key="mode.value"
              :value="mode.value"
              :title="mode.label"
              class="min-w-0 flex-1 basis-0 [&>span]:min-w-0"
            >
              <component :is="mode.icon" class="me-1.5 inline-block size-4 align-[-3px]" />
              {{ mode.label }}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </CardContent>
    </Card>

    <MasterPasswordSettings />
    <UnlockSessionSettings />

    <Card>
      <CardHeader>
        <CardTitle>{{ t("settings.global.tokenBlacklists") }}</CardTitle>
        <CardDescription>{{ t("settings.global.tokenBlacklistsDesc") }}</CardDescription>
      </CardHeader>

      <CardContent class="grid grid-cols-[1fr_auto] gap-4">
        <div class="col-span-2 grid grid-cols-subgrid items-start">
          <Label for="nsfw-blacklist">{{ t("settings.global.nsfwTokensBlacklist") }}</Label>
          <Switch id="nsfw-blacklist" class="justify-self-end" v-model="nsfwBlacklist" />
        </div>

        <div class="col-span-2 grid grid-cols-subgrid items-start">
          <Label for="scam-blacklist">{{ t("settings.global.scamTokensBlacklist") }}</Label>
          <Switch id="scam-blacklist" class="justify-self-end" v-model="scamBlacklist" />
        </div>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>{{ t("settings.global.network") }}</CardTitle>
        <CardDescription>{{ t("settings.global.networkDesc") }}</CardDescription>
      </CardHeader>

      <CardContent class="flex flex-col gap-4">
        <FormField :validation="r$.relayUrl">
          <Label for="relay-url">{{ t("settings.global.relayServer") }}</Label>
          <RelayPicker v-model="relayUrl" :pending="r$.relayUrl.$pending" />

          <template v-if="relayStarting && !r$.relayUrl.$error" #description>
            <span id="relay-starting" class="text-warning flex items-start gap-1.5">
              <TriangleAlertIcon class="size-3.5 shrink-0 translate-y-px" aria-hidden="true" />
              {{ t("settings.global.relayStarting") }}
            </span>
          </template>
        </FormField>

        <FormField :validation="r$.explorerUrl">
          <Label for="explorer-url">{{ t("settings.global.explorerUrl") }}</Label>
          <Input id="explorer-url" v-model="explorerUrl" />
        </FormField>

        <FormField :validation="r$.ipfsGateway">
          <Label for="ipfs-gateway">{{ t("settings.global.ipfsGateway") }}</Label>
          <Input id="ipfs-gateway" v-model="ipfsGateway" />
        </FormField>

        <FormField v-if="MAINNET" :validation="r$.nameServiceUrl">
          <Label for="name-service-url">{{ t("settings.global.nameService") }}</Label>
          <Input id="name-service-url" v-model="nameServiceUrl" />
          <template #description>{{ t("settings.global.nameServiceDesc") }}</template>
        </FormField>
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>{{ t("settings.global.advanced") }}</CardTitle>
        <CardDescription>{{ t("settings.global.advancedDesc") }}</CardDescription>
      </CardHeader>

      <CardContent class="grid grid-cols-[1fr_auto] gap-4">
        <div class="col-span-2 grid grid-cols-subgrid items-start">
          <Label class="flex flex-col items-start gap-1">
            {{ t("settings.global.ledger") }}
            <span class="text-muted-foreground text-xs font-normal hyphens-auto">
              {{ t("settings.global.ledgerTransportDesc") }}
            </span>
          </Label>
          <Popover v-model:open="ledgerTransportsState.isPopoverOpen">
            <PopoverTrigger as-child>
              <Button variant="outline" class="min-w-[110px]">
                <span class="grow">{{
                  transportsDisplayName.get(app.settings.ledger.transport)
                }}</span>
                <ChevronsUpDownIcon class="size-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>

            <PopoverContent class="w-(--reka-popover-trigger-width) p-0">
              <Command reset-search-term-on-blur>
                <CommandInput :placeholder="t('common.search')" />
                <CommandList class="max-h-[200px]">
                  <CommandGroup>
                    <CommandItem
                      v-for="transport in ledgerTransportsState.available"
                      :key="transport"
                      class="justify-between gap-2"
                      :value="transport"
                      @select="selectLedgerTransport(transport)"
                    >
                      <div>{{ transportsDisplayName.get(transport) }}</div>

                      <CheckIcon
                        :class="
                          cn(
                            'mr-2 h-4 w-4',
                            transport === app.settings.ledger.transport
                              ? 'opacity-100'
                              : 'opacity-0'
                          )
                        "
                      />
                    </CommandItem>
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>

        <div class="col-span-2 grid grid-cols-subgrid items-start">
          <Label for="dev-mode" class="flex flex-col items-start gap-1">
            {{ t("settings.global.devMode") }}
            <span class="text-muted-foreground text-xs font-normal hyphens-auto">
              {{ t("settings.global.devModeDesc") }}
            </span>
          </Label>
          <Switch id="dev-mode" class="justify-self-end" v-model="app.settings.devMode" />
        </div>
      </CardContent>
    </Card>
  </div>
</template>
