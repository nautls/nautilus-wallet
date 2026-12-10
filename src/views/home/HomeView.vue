<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, useTemplateRef, watch } from "vue";
import { ArrowDownLeftIcon, ArrowUpRightIcon, ClockIcon, SearchIcon, XIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { AssetBalance, useWalletStore } from "@/stores/walletStore";
import { AssetIcon, AssetImageSandbox, AssetInfoDialog, SwapIcon } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { BigNumber, bn } from "@/common/bigNumber";
import { cn, isErg } from "@/common/utils";
import { BalanceDirection, useBalanceChanges } from "@/composables/useBalanceChanges";
import { useCollapseTransition } from "@/composables/useCollapseTransition";
import { useFormat } from "@/composables/useFormat";
import { useNewFeature } from "@/composables/useNewFeature";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import { TOP_SHADOW_LAYER } from "@/composables/useScrollEdges";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import WalletAlerts from "./components/WalletAlerts.vue";

const app = useAppStore();
const assetsStore = useAssetsStore();
const wallet = useWalletStore();
const format = useFormat();

const { t } = useI18n({ useScope: "global" });
const route = useRoute();

// the lists were already on screen before the view slid over them
const animateLists = !route.meta.slidBack;

const LOADER_DELAY_MS = 300;
const BALANCE_DELTA_MS = 4000;

const swap = useNewFeature("swap");

const actions = computed(() => [
  { id: "send", to: "/send", icon: ArrowUpRightIcon, label: t("header.nav.send") },
  {
    id: "swap",
    to: "/swap",
    icon: SwapIcon,
    label: t("header.nav.swap"),
    isNew: swap.isNew.value
  },
  { id: "receive", to: "/receive", icon: ArrowDownLeftIcon, label: t("header.nav.receive") }
]);

const filter = ref("");
const currentTab = ref<"tokens" | "collectibles">("tokens");
const { open: _openAssetInfoDialog } = useProgrammaticDialog(AssetInfoDialog);

const ergPrice = computed(() => assetsStore.ergPrice);
const containsArtwork = computed(() => wallet.artworkBalance.length > 0);
// a token's amount and kind are unknown until its metadata loads; one that failed to load is
// listed without an amount while it's tried again
const knownBalance = computed(() => wallet.nonArtworkBalance.filter((a) => a.metadata));
const tokens = computed(() =>
  filtered(
    wallet.nonArtworkBalance.filter((a) => a.metadata || assetsStore.unavailable.has(a.tokenId))
  )
);
const collectibles = computed(() => filtered(wallet.artworkBalance));
const normalizedFilter = computed(() => filter.value.trim().toLocaleLowerCase());

const searching = ref(false);
const searchInput = useTemplateRef<{ $el: HTMLInputElement }>("searchInput");
const searchButton = useTemplateRef<{ $el: HTMLButtonElement }>("searchButton");

async function openSearch() {
  searching.value = true;
  await nextTick();
  searchInput.value?.$el.focus();
}

async function closeSearch(restoreFocus = true) {
  filter.value = "";
  searching.value = false;
  if (!restoreFocus) return;
  await nextTick();
  searchButton.value?.$el.focus();
}

function onSearchBlur() {
  if (normalizedFilter.value === "") closeSearch(false);
}

// once stuck, the bar takes over the app header's shadow, which App.vue hides
const tabsBar = useTemplateRef<HTMLElement>("tabsBar");
const tabsStuck = ref(false);

function onScroll(event: Event) {
  if (!(event.target instanceof HTMLElement) || !tabsBar.value) return;
  const top = event.target.getBoundingClientRect().top;
  tabsStuck.value =
    event.target.scrollTop > 0 && tabsBar.value.getBoundingClientRect().top <= top + 0.5;
}

// a wallet that has never synced has no balance to show yet, only a placeholder ERG row
const balancePending = computed(
  () => wallet.loading || (wallet.syncing && !wallet.synced) || !assetsStore.pricesLoaded
);
const hasFiatRate = computed(() => ergPrice.value > 0);

// loads that finish within the delay would only flash the loader
const showLoader = ref(false);
watch(
  balancePending,
  (pending, _, onCleanup) => {
    if (!pending) {
      showLoader.value = false;
      return;
    }

    const timer = setTimeout(() => (showLoader.value = true), LOADER_DELAY_MS);
    onCleanup(() => clearTimeout(timer));
  },
  { immediate: true }
);

// until the first load ends there are no amounts to keep showing, only the placeholder ERG row
const firstLoadDone = ref(!wallet.loading);
watch(
  () => wallet.loading,
  (loading) => {
    if (!loading) firstLoadDone.value = true;
  }
);

const hideAmounts = computed(
  () =>
    (wallet.syncing && !wallet.synced) ||
    !assetsStore.pricesLoaded ||
    (wallet.loading && (showLoader.value || !firstLoadDone.value))
);

const ergTotal = computed(() =>
  knownBalance.value.reduce(
    (acc, a) => acc.plus(a.balance.times(isErg(a.tokenId) ? 1 : rate(a.tokenId))),
    bn(0)
  )
);

const balanceChanges = useBalanceChanges(
  () => wallet.id,
  () => wallet.nonArtworkBalance,
  (tokenId) => wallet.unfilteredBalance.some((x) => x.tokenId === tokenId),
  () => !wallet.loading && !hideAmounts.value && !app.settings.hideBalances,
  showTotalChange
);

const totalMove = ref<{ key: number; direction?: BalanceDirection }>({ key: 0 });
const totalDelta = ref<{ text: string; gain: boolean }>();
let totalDeltaTimer: ReturnType<typeof setTimeout> | undefined;

function showTotalChange(deltas: Map<string, BigNumber>) {
  let delta = bn(0);
  for (const [tokenId, amount] of deltas) {
    delta = delta.plus(amount.times(isErg(tokenId) ? 1 : rate(tokenId)));
  }
  if (hasFiatRate.value) delta = delta.times(ergPrice.value);
  // the total shows two decimals, so smaller changes don't show in it
  if (delta.abs().lt(0.005)) return;

  const gain = delta.isPositive();
  const amount = hasFiatRate.value
    ? formatCurrencyAmount(delta.abs(), 2)
    : format.number.currency(delta.abs(), "erg", 2);
  totalDelta.value = { text: `${gain ? "+" : "\u2212"}${amount}`, gain };

  clearTimeout(totalDeltaTimer);
  totalDeltaTimer = setTimeout(() => (totalDelta.value = undefined), BALANCE_DELTA_MS);
}

function hideTotalChange() {
  clearTimeout(totalDeltaTimer);
  totalDelta.value = undefined;
}

onScopeDispose(() => clearTimeout(totalDeltaTimer));

const collapse = useCollapseTransition();

// rows also come and go when filtering or switching wallets, which must stay instant
function onRowEnter(el: Element, done: () => void) {
  if (!balanceChanges.isNew((el as HTMLElement).dataset.tokenId!)) return done();
  collapse.enter(el, done);
}

function onRowLeave(el: Element, done: () => void) {
  if (!balanceChanges.isRemoved((el as HTMLElement).dataset.tokenId!)) return done();
  collapse.leave(el, done);
}

// tokens without a rate aren't in the total, so neither is their pending part
const incomingTotal = computed(() =>
  knownBalance.value.reduce(
    (acc, a) =>
      a.incoming ? acc.plus(a.incoming.times(isErg(a.tokenId) ? 1 : rate(a.tokenId))) : acc,
    bn(0)
  )
);
const incomingValue = computed(() =>
  hasFiatRate.value ? incomingTotal.value.times(ergPrice.value) : incomingTotal.value
);
const pendingAssets = computed(() => wallet.balance.filter((a) => a.incoming && a.metadata));
const incomingInTotal = computed(() => incomingValue.value.gte(0.005));
// pending tokens without a rate aren't in the total, but their rows are still marked
const showIncoming = computed(() => !hideAmounts.value && pendingAssets.value.length > 0);
const formattedIncoming = computed(() =>
  hasFiatRate.value
    ? formatCurrencyAmount(incomingValue.value, 2)
    : format.number.currency(incomingValue.value, "erg", 2)
);

const totalValue = computed(() =>
  hasFiatRate.value ? ergTotal.value.times(ergPrice.value) : ergTotal.value
);
const formattedTotal = computed(() =>
  hasFiatRate.value
    ? formatCurrencyAmount(totalValue.value, 2)
    : format.number.currency(totalValue.value, "erg", 2)
);

// moves on balance and price changes alike; only balance changes show a delta
watch(
  () => ({
    walletId: wallet.id,
    inFiat: hasFiatRate.value,
    live: !wallet.loading && !hideAmounts.value && !app.settings.hideBalances,
    value: totalValue.value,
    text: formattedTotal.value
  }),
  (now, before) => {
    if (!now.live || !before.live || now.text === before.text) return;
    if (now.walletId !== before.walletId || now.inFiat !== before.inFiat) return;

    const direction = now.value.gt(before.value) ? "up" : "down";
    totalMove.value = { key: totalMove.value.key + 1, direction };
  }
);

watch(
  () => wallet.id,
  () => {
    closeSearch(false);
    currentTab.value = "tokens";
    hideTotalChange();
  }
);

function filtered(assets: AssetBalance[]): AssetBalance[] {
  if (normalizedFilter.value === "" || assets.length === 0) return assets;

  const term = normalizedFilter.value;
  return assets.filter(
    (a) => a.metadata?.name?.toLocaleLowerCase().includes(term) || a.tokenId.startsWith(term)
  );
}

function price(tokenId: string): BigNumber {
  const r = rate(tokenId);
  return r ? bn(r).times(ergPrice.value) : bn(0);
}

function rate(tokenId: string): number {
  return assetsStore.ergRate(tokenId);
}

function formatCurrencyAmount(value: BigNumber, decimals?: number): string {
  return format.number.currency(value, app.settings.conversionCurrency, decimals);
}

function formatCoinPrice(amount: number, decimals = 9): string {
  return format.number.currency(BigNumber(amount ?? 0), "erg", decimals);
}

function openAssetInfoDialog(tokenId: string) {
  if (tokenId === ERG_TOKEN_ID) return;
  _openAssetInfoDialog({ tokenId });
}
</script>

<template>
  <ScrollArea type="scroll" @scroll.capture.passive="onScroll">
    <div class="flex flex-col gap-4 p-4">
      <div class="flex flex-col items-center gap-1 pt-1 pb-4 text-center">
        <div class="max-w-full">
          <h2
            class="truncate text-3xl leading-9 tabular-nums"
            :aria-busy="balancePending && !app.settings.hideBalances"
          >
            <template v-if="app.settings.hideBalances">
              <HiddenAmount :length="6" :label="t('asset.balanceHidden')" />
            </template>
            <template v-else-if="hideAmounts">
              <Skeleton
                class="mt-1 inline-block h-7 w-32 align-top"
                :class="{ invisible: !showLoader }"
              />
              <span class="sr-only">{{ t("asset.loadingBalance") }}</span>
            </template>
            <Transition v-else :name="`balance-${totalMove.direction}`" mode="out-in">
              <span :key="totalMove.key" class="block truncate">{{ formattedTotal }}</span>
            </Transition>
          </h2>
        </div>
        <Transition name="balance-caption" mode="out-in">
          <p
            v-if="totalDelta && !hideAmounts && !app.settings.hideBalances"
            key="delta"
            data-balance-delta
            class="text-xs font-medium tabular-nums"
            :class="{ 'text-success': totalDelta.gain }"
          >
            {{ totalDelta.text }}
          </p>
          <p v-else key="label" class="text-muted-foreground text-xs">
            {{
              hasFiatRate || hideAmounts || app.settings.hideBalances
                ? t("asset.totalBalance")
                : t("asset.totalBalanceNoRate", {
                    currency: app.settings.conversionCurrency.toUpperCase()
                  })
            }}
          </p>
        </Transition>
        <span class="sr-only" aria-live="polite">
          {{ totalDelta ? t("asset.balanceChanged", { amount: totalDelta.text }) : "" }}
        </span>
        <Transition name="balance-caption">
          <div v-if="showIncoming">
            <Popover>
              <PopoverTrigger as-child>
                <button
                  id="pending-balance-info"
                  type="button"
                  class="border-warning/70 text-warning-text hover:bg-warning/10 focus-visible:ring-ring/50 mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-dashed px-2.5 py-0.5 text-xs font-medium tabular-nums transition-colors outline-none focus-visible:ring-[3px]"
                >
                  <ClockIcon class="size-3" aria-hidden="true" />
                  {{
                    !incomingInTotal
                      ? t("asset.pending.unpriced")
                      : app.settings.hideBalances
                        ? t("asset.pending.includesHidden")
                        : t("asset.pending.includes", { amount: formattedIncoming })
                  }}
                </button>
              </PopoverTrigger>
              <PopoverContent data-pending-balance-explainer class="w-72 text-left text-xs">
                <p class="mb-1.5 text-sm font-semibold">{{ t("asset.pending.title") }}</p>
                <ul v-if="!app.settings.hideBalances" class="mb-2 flex flex-col gap-1 tabular-nums">
                  <li
                    v-for="asset in pendingAssets"
                    :key="asset.tokenId"
                    data-pending-asset
                    class="text-warning-text flex items-center gap-1.5 font-medium"
                  >
                    <ClockIcon class="size-3 shrink-0" aria-hidden="true" />
                    <span class="truncate">{{
                      format.number.namedCurrency(asset.incoming, format.asset.name(asset))
                    }}</span>
                  </li>
                </ul>
                <p class="text-muted-foreground mb-2">{{ t("asset.pending.description") }}</p>
                <p>{{ t("asset.pending.advice") }}</p>
              </PopoverContent>
            </Popover>
          </div>
        </Transition>
      </div>

      <nav class="-mt-2 flex flex-row justify-center gap-6" :aria-label="t('asset.actions')">
        <router-link
          v-for="action in actions"
          :id="`home-${action.id}`"
          :key="action.id"
          :to="action.to"
          class="group text-muted-foreground hover:text-foreground flex w-16 flex-col items-center gap-1.5 py-1 text-xs font-medium transition-colors outline-none"
        >
          <span
            class="bg-secondary text-secondary-foreground group-focus-visible:ring-ring/50 relative flex size-11 items-center justify-center rounded-full transition-[background-color,box-shadow] duration-200 ease-out group-hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_5%)] group-focus-visible:ring-[3px]"
          >
            <component :is="action.icon" class="size-5 stroke-[1.75px]" aria-hidden="true" />
            <span
              v-if="action.isNew"
              data-new-badge
              class="bg-primary text-primary-foreground ring-background absolute -top-1 -right-3 rounded-full px-1.5 py-px text-[10px] leading-tight font-semibold ring-2"
              >{{ t("asset.newFeature") }}</span
            >
          </span>
          {{ action.label }}
        </router-link>
      </nav>

      <WalletAlerts />

      <Tabs v-model="currentTab" class="w-full">
        <div
          ref="tabsBar"
          data-asset-tabs
          :data-shadow="tabsStuck || undefined"
          :class="
            cn(
              'bg-background sticky top-0 z-10 -mx-4 -my-2 flex flex-row items-center px-4 py-2',
              TOP_SHADOW_LAYER
            )
          "
        >
          <TabsList :class="{ invisible: searching }" :inert="searching || undefined">
            <TabsTrigger value="tokens">{{ t("asset.tabs.tokens") }}</TabsTrigger>
            <TabsTrigger value="collectibles" :disabled="!containsArtwork">
              {{ t("asset.tabs.collectibles") }}
            </TabsTrigger>
          </TabsList>

          <div class="grow"></div>

          <Button
            v-if="!searching"
            id="asset-search-open"
            ref="searchButton"
            variant="ghost"
            size="icon"
            :aria-label="t('asset.search.open')"
            @click="openSearch"
          >
            <SearchIcon />
          </Button>
          <div
            v-else
            class="animate-in fade-in-0 slide-in-from-right-4 absolute inset-x-4 inset-y-2 flex items-center duration-150"
          >
            <SearchIcon
              class="text-muted-foreground pointer-events-none absolute left-3 size-4"
              aria-hidden="true"
            />
            <Input
              id="asset-search"
              ref="searchInput"
              v-model="filter"
              type="search"
              autocomplete="off"
              spellcheck="false"
              :aria-label="t('asset.search.label')"
              :placeholder="t('asset.search.placeholder')"
              class="pr-8 pl-9 [&::-webkit-search-cancel-button]:hidden"
              @keydown.esc.prevent="closeSearch()"
              @blur="onSearchBlur"
            />
            <Button
              id="asset-search-close"
              size="condensed"
              variant="minimal"
              type="button"
              tabindex="-1"
              class="text-muted-foreground absolute inset-y-0 end-0 flex h-full cursor-default items-center justify-center pr-3 pl-1 [&_svg]:size-4"
              :aria-label="t('asset.search.close')"
              @click="closeSearch()"
            >
              <XIcon />
            </Button>
          </div>
        </div>

        <TabsContent value="tokens">
          <p
            v-if="tokens.length === 0 && normalizedFilter"
            class="text-muted-foreground py-8 text-center text-sm"
          >
            {{ t("asset.noAssetsFound") }}
          </p>
          <Transition name="slide-up" :appear="animateLists">
            <TransitionGroup
              tag="div"
              data-token-list
              class="flex flex-col"
              :css="false"
              move-class="transition-none"
              @enter="onRowEnter"
              @leave="onRowLeave"
            >
              <Button
                v-for="asset in tokens"
                :key="asset.tokenId"
                :data-token-id="asset.tokenId"
                variant="ghost"
                :class="
                  cn(
                    'h-auto gap-3 px-3 py-2.5 text-left [&_svg]:size-9',
                    isErg(asset.tokenId) && 'cursor-default',
                    balanceChanges.isNew(asset.tokenId) && 'animate-token-new'
                  )
                "
                @click="openAssetInfoDialog(asset.tokenId)"
              >
                <AssetIcon class="size-9" :token-id="asset.tokenId" :type="asset.metadata?.type" />

                <div
                  class="flex grow flex-col gap-0.5 align-middle text-sm"
                  :class="{ 'font-semibold': isErg(asset.tokenId) }"
                >
                  <p>{{ format.asset.name(asset) }}</p>

                  <p class="text-muted-foreground truncate text-xs">
                    {{ format.asset.id(asset.tokenId) }}
                  </p>
                </div>

                <div class="flex flex-col items-end gap-0.5 whitespace-nowrap tabular-nums">
                  <template v-if="app.settings.hideBalances">
                    <HiddenAmount />
                  </template>
                  <template v-else-if="hideAmounts">
                    <Skeleton class="my-0.5 h-4 w-16" :class="{ invisible: !showLoader }" />
                    <span class="sr-only">{{ t("asset.loadingBalance") }}</span>
                  </template>
                  <template v-else-if="!asset.metadata">
                    <Skeleton class="my-0.5 h-4 w-16" data-amount-unavailable />
                    <span class="sr-only">{{ t("asset.loadingBalance") }}</span>
                  </template>
                  <template v-else>
                    <Transition
                      :name="`balance-${balanceChanges.direction(asset.tokenId)}`"
                      mode="out-in"
                    >
                      <span
                        :key="balanceChanges.amountKey(asset.tokenId)"
                        class="inline-flex flex-row-reverse items-baseline gap-1.5 [--balance-shift:0.3em]"
                      >
                        <span>{{ format.number.decimal(asset.balance) }}</span>
                        <TooltipProvider v-if="asset.incoming" :delay-duration="100">
                          <Tooltip>
                            <TooltipTrigger as-child>
                              <span
                                data-pending-amount
                                class="text-warning-text -m-1 inline-flex self-center p-1"
                              >
                                <ClockIcon class="size-3.5!" aria-hidden="true" />
                                <span class="sr-only">{{
                                  t("asset.pending.amount", {
                                    amount: format.number.decimal(asset.incoming)
                                  })
                                }}</span>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent
                              data-pending-amount-tooltip
                              class="max-w-72 text-center"
                            >
                              {{
                                t("asset.pending.includesAsset", {
                                  amount: format.number.decimal(asset.incoming),
                                  asset: format.asset.name(asset)
                                })
                              }}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </span>
                    </Transition>

                    <TooltipProvider :delay-duration="100" v-if="rate(asset.tokenId)">
                      <Tooltip>
                        <TooltipTrigger as-child>
                          <span class="text-muted-foreground text-xs">
                            {{ formatCurrencyAmount(asset.balance.times(price(asset.tokenId)), 2) }}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent class="text-center">
                          <p class="pb-1 font-bold">
                            {{ format.number.namedCurrency(1, asset.metadata?.name) }}
                          </p>
                          <p>{{ formatCurrencyAmount(price(asset.tokenId), 2) }}</p>
                          <p v-if="!isErg(asset.tokenId)">
                            {{ formatCoinPrice(rate(asset.tokenId)) }}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </template>
                </div>
              </Button>
            </TransitionGroup>
          </Transition>
        </TabsContent>

        <TabsContent value="collectibles">
          <p
            v-if="collectibles.length === 0 && normalizedFilter"
            class="text-muted-foreground py-8 text-center text-sm"
          >
            {{ t("asset.noAssetsFound") }}
          </p>
          <Transition name="slide-up" :appear="animateLists">
            <div
              class="grid grid-cols-2 justify-stretch gap-4 pt-3 pb-4 sm:grid-cols-4 md:grid-cols-2"
            >
              <div
                v-for="nft in collectibles"
                :key="nft.tokenId"
                class="bg-card text-card-foreground relative rounded-md border shadow-sm"
              >
                <AssetImageSandbox
                  :src="nft.metadata?.artworkUrl"
                  class="h-40 w-full overflow-hidden rounded-md"
                  height="10rem"
                  object-fit="cover"
                  overflow="hidden"
                />

                <div
                  class="bg-scrim/70 text-scrim-foreground absolute bottom-1 left-1 max-w-32 truncate rounded-md px-2.5 py-0.5 font-normal"
                >
                  {{ nft.metadata?.name ?? nft.tokenId }}
                </div>
                <div
                  v-if="nft.incoming"
                  data-pending-amount
                  class="bg-warning text-warning-foreground absolute top-1 left-1 flex h-6 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
                >
                  <ClockIcon class="size-3" aria-hidden="true" />
                  {{ t("asset.pending.badge") }}
                </div>
                <div
                  v-if="!nft.balance.eq(1) && !app.settings.hideBalances"
                  class="bg-scrim/70 text-scrim-foreground absolute top-1 right-1 flex h-6 min-w-6 rounded-full px-2 py-0.5 font-normal"
                >
                  <span class="m-auto">{{ format.number.decimal(nft.balance) }}</span>
                </div>

                <!-- clickable overlay -->
                <Button
                  class="hover:bg-scrim absolute top-0 left-0 h-40 w-full bg-transparent opacity-30"
                  variant="ghost"
                  @click="openAssetInfoDialog(nft.tokenId)"
                ></Button>
              </div>
            </div>
          </Transition>
        </TabsContent>
      </Tabs>
    </div>
  </ScrollArea>
</template>
