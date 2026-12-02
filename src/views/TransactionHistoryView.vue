<script setup lang="ts">
import {
  ArrowDownRightIcon,
  ArrowUpDownIcon,
  ArrowUpRightIcon,
  ClockIcon,
  EqualIcon
} from "@lucide/vue";
import type BigNumber from "bignumber.js";
import { computed, reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { useChainStore } from "@/stores/chainStore";
import { AssetIcon } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { TransactionSignDialog, TxActionButton } from "@/components/transaction";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { createRBFCancellationTransaction } from "@/chains/ergo/transaction/builder";
import { bn, decimalize } from "@/common/bigNumber";
import { useFormat, useProgrammaticDialog } from "@/composables";
import { useTxHistory } from "@/composables/useTxHistory";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import type { TransactionSummary } from "@/types/transactions";

const SETTLED_CONFIRMATIONS = 20;
const ASSET_LIMIT = 3;

type Kind = "received" | "sent" | "mixed" | "noChange";

const KIND_ICONS = {
  received: ArrowDownRightIcon,
  sent: ArrowUpRightIcon,
  mixed: ArrowUpDownIcon,
  noChange: EqualIcon
};

const formatter = useFormat();
const { open: openTransactionSignDialog } = useProgrammaticDialog(TransactionSignDialog);

const assets = useAssetsStore();
const chain = useChainStore();
const app = useAppStore();
const { items, loading, available, failed, end, more, retry, chainedOn, waitsOn } = useTxHistory();
const { t, d, n } = useI18n();

const expanded = reactive(new Set<string>());

// pending txs have no block time yet, so they join today's group
const groups = computed(() => {
  const today = new Date();
  const result: { key: string; label: string; rows: ReturnType<typeof row>[] }[] = [];

  for (const tx of items.value) {
    const date = new Date(tx.timestamp ?? today);
    const key = date.toDateString();
    let group = result.at(-1);
    if (group?.key !== key) {
      group = { key, label: dayLabel(date, today), rows: [] };
      result.push(group);
    }
    group.rows.push(row(tx));
  }

  for (const { rows } of result) {
    for (let i = 0; i < rows.length - 1; i++) {
      const [a, b] = [rows[i], rows[i + 1]];
      a.linkNext = a.waits.includes(b.tx.transactionId) || b.waits.includes(a.tx.transactionId);
    }
  }

  return result;
});

watch(
  items,
  (items) => {
    const tokenIds = items.flatMap((x) => [...x.delta.tokens.keys()]);
    if (tokenIds.length > 0) assets.loadMetadata(tokenIds);
  },
  { immediate: true }
);

function row(tx: TransactionSummary) {
  const entries = mapDelta(tx.delta);
  const collapsed = !expanded.has(tx.transactionId) && entries.length > ASSET_LIMIT + 1;
  return {
    tx,
    entries: collapsed ? entries.slice(0, ASSET_LIMIT) : entries,
    hidden: collapsed ? entries.length - ASSET_LIMIT : 0,
    kind: kindOf(entries),
    status: statusOf(tx),
    waits: tx.height === undefined ? waitsOn(tx.transactionId) : [],
    chained: tx.cancelable ? chainedOn(tx.transactionId).length : 0,
    linkNext: false
  };
}

function shortId(txId: string): string {
  return formatter.string.shorten(txId, 7, "none");
}

function dayLabel(date: Date, today: Date): string {
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return t("transaction.history.today");
  if (date.toDateString() === yesterday.toDateString()) return t("transaction.history.yesterday");
  return date.getFullYear() === today.getFullYear()
    ? d(date, { weekday: "short", month: "short", day: "numeric" })
    : d(date, { dateStyle: "medium" });
}

function mapDelta(delta: TransactionSummary["delta"]) {
  const tokens = [...delta.tokens].map(([tokenId, amount]) => token(tokenId, amount));
  return delta.nanoErgs === 0n ? tokens : [token(ERG_TOKEN_ID, delta.nanoErgs), ...tokens];
}

function token(tokenId: string, amount: bigint) {
  const metadata = assets.metadata.get(tokenId);
  return {
    tokenId,
    amount: decimalize(bn(amount.toString()), metadata?.decimals),
    metadata
  };
}

function kindOf(entries: { amount: BigNumber }[]): Kind {
  const out = entries.some((x) => x.amount.isNegative());
  const into = entries.some((x) => !x.amount.isNegative());
  if (out && into) return "mixed";
  if (out) return "sent";
  if (into) return "received";
  return "noChange";
}

function getTransactionExplorerUrl(txId: string): string {
  return new URL(`/transactions/${txId}`, app.settings.explorerUrl).toString();
}

function statusOf(tx: TransactionSummary) {
  const confirmations = tx.height === undefined ? 0 : Math.max(chain.height - tx.height + 1, 1);
  const count = t("transaction.history.txState", { count: n(confirmations) }, confirmations);
  if (!tx.timestamp) return { confirmations, label: count };

  const time = d(tx.timestamp, { timeStyle: "short" });
  return confirmations >= SETTLED_CONFIRMATIONS
    ? { confirmations, label: time, hint: count }
    : { confirmations, label: count, hint: time };
}

function positive(n: BigNumber): BigNumber {
  return n.isNegative() ? n.negated() : n;
}

function cancelTransaction(tx: TransactionSummary) {
  const chained = chainedOn(tx.transactionId);
  const txIds = chained.map(shortId).join(", ");

  openTransactionSignDialog({
    transactionBuilder: () => createRBFCancellationTransaction(tx.transactionId),
    title: t("transaction.history.cancelTitle"),
    notice: t("transaction.history.cancelNotice", { txId: shortId(tx.transactionId) }),
    warning: chained.length
      ? t("transaction.history.cancelsChained", { count: chained.length, txIds }, chained.length)
      : undefined
  });
}
</script>

<template>
  <ScrollArea type="scroll">
    <Transition name="slide-up" appear>
      <div class="flex flex-col gap-4 px-4 pb-4" :class="{ 'pt-4': !groups.length && !loading }">
        <TooltipProvider :delay-duration="100">
          <div v-if="groups.length || loading" class="flex flex-col">
            <section v-for="group in groups" :key="group.key">
              <h2
                class="bg-background text-muted-foreground sticky top-0 z-10 -mx-4 px-4 pt-4 pb-1 text-xs font-medium"
              >
                {{ group.label }}
              </h2>

              <ol class="divide-border flex flex-col divide-y">
                <li
                  v-for="{ tx, entries, hidden, kind, status, chained, linkNext } in group.rows"
                  :key="tx.transactionId"
                  :data-tx-id="tx.transactionId"
                  class="relative flex gap-3 py-4"
                >
                  <span
                    v-if="linkNext"
                    aria-hidden="true"
                    data-chain-link
                    class="bg-warning absolute top-13 -bottom-3 left-4 w-px"
                  />
                  <div aria-hidden="true" class="relative size-8 shrink-0">
                    <span
                      v-if="tx.height === undefined"
                      class="bg-warning/40 motion-safe:animate-ripple absolute inset-0 rounded-full"
                    />
                    <span
                      class="relative flex size-8 items-center justify-center rounded-full border [&_svg]:size-4"
                      :class="[
                        tx.height === undefined
                          ? 'border-warning bg-background'
                          : 'bg-accent border-transparent',
                        {
                          'text-success': kind === 'received',
                          'text-destructive': kind === 'sent',
                          'text-muted-foreground': kind === 'mixed' || kind === 'noChange'
                        }
                      ]"
                    >
                      <component :is="KIND_ICONS[kind]" />
                    </span>
                  </div>

                  <div class="flex min-w-0 grow flex-col">
                    <p class="text-sm font-semibold">{{ t(`transaction.history.${kind}`) }}</p>

                    <div
                      class="text-muted-foreground flex flex-wrap items-baseline gap-x-1.5 text-xs"
                    >
                      <Tooltip :disabled="!status.hint">
                        <TooltipTrigger
                          :data-confirmations="status.confirmations"
                          :tabindex="status.hint ? undefined : -1"
                          class="focus-visible:ring-ring/50 cursor-default rounded-xs whitespace-nowrap outline-none focus-visible:ring-3"
                          :class="{ 'text-warning-text font-medium': status.confirmations === 0 }"
                        >
                          {{ status.label }}
                        </TooltipTrigger>
                        <TooltipContent>{{ status.hint }}</TooltipContent>
                      </Tooltip>
                      <span
                        aria-hidden="true"
                        class="size-0.5 shrink-0 self-center rounded-full bg-current"
                      />
                      <Link
                        class="hover:text-foreground text-nowrap"
                        external
                        :aria-label="
                          t('transaction.history.txTitle', {
                            txId: shortId(tx.transactionId)
                          })
                        "
                        :href="getTransactionExplorerUrl(tx.transactionId)"
                      >
                        {{ shortId(tx.transactionId) }}
                      </Link>
                    </div>

                    <ul v-if="entries.length" class="mt-3 flex flex-col gap-2">
                      <li
                        v-for="asset in entries"
                        :key="asset.tokenId"
                        class="flex items-center gap-2 text-sm"
                      >
                        <AssetIcon class="size-5 min-w-5" :token-id="asset.tokenId" />
                        <span class="min-w-0 grow truncate">
                          {{ asset.metadata?.name ?? formatter.string.shorten(asset.tokenId, 10) }}
                        </span>
                        <HiddenAmount v-if="app.settings.hideBalances" />
                        <span
                          v-else
                          class="font-medium whitespace-nowrap tabular-nums"
                          :class="{ 'text-success': !asset.amount.isNegative() }"
                        >
                          <span class="mr-px">{{ asset.amount.isNegative() ? "−" : "+" }}</span>
                          <span>{{ formatter.number.decimal(positive(asset.amount)) }}</span>
                        </span>
                      </li>
                    </ul>

                    <button
                      v-if="hidden"
                      type="button"
                      data-show-more-assets
                      class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 mt-1 -mb-1 self-start rounded-xs py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3"
                      @click="expanded.add(tx.transactionId)"
                    >
                      {{ t("transaction.history.moreAssets", { count: hidden }, hidden) }}
                    </button>

                    <TxActionButton
                      v-if="tx.cancelable"
                      variant="outline"
                      size="sm"
                      class="mt-3 w-auto self-start"
                      @click="cancelTransaction(tx)"
                    >
                      {{ t("transaction.history.cancelTxs", { count: chained + 1 }, chained + 1) }}
                    </TxActionButton>
                  </div>
                </li>
              </ol>
            </section>

            <div v-if="loading" aria-hidden="true">
              <Skeleton v-if="!items.length" class="mt-4 mb-2 h-3.5 w-14" />
              <ol
                class="divide-border flex flex-col divide-y"
                :class="{ 'border-t': items.length }"
              >
                <li
                  v-for="i in items.length ? 1 : 5"
                  :key="`skeleton-${i}`"
                  class="flex gap-3 py-4"
                >
                  <Skeleton class="size-8 shrink-0 rounded-full" />
                  <div class="flex grow flex-col gap-1.5">
                    <Skeleton class="h-4 w-20" />
                    <Skeleton class="h-3.5 w-32" />
                    <div class="mt-3 flex items-center gap-2">
                      <Skeleton class="size-5 rounded-full" />
                      <Skeleton class="h-4 w-16" />
                      <div class="grow"></div>
                      <Skeleton class="h-4 w-12" />
                    </div>
                  </div>
                </li>
              </ol>
            </div>
          </div>
        </TooltipProvider>

        <template v-if="!loading">
          <div v-if="!available" class="text-muted-foreground mt-28 text-center text-sm">
            {{ t("transaction.history.noRelay") }}
          </div>

          <template v-else-if="failed">
            <p class="text-muted-foreground text-center text-sm">
              {{ t("transaction.history.loadError") }}
            </p>
            <Button id="history-retry" class="w-full" variant="outline" @click="retry()">
              {{ t("common.tryAgain") }}
            </Button>
          </template>

          <div
            v-else-if="end && !items.length"
            class="text-muted-foreground mt-28 flex flex-col items-center gap-4 text-center text-sm"
          >
            <ClockIcon :size="48" class="stroke-[1.5px]" />
            {{ t("transaction.history.empty") }}
          </div>

          <Button
            v-else-if="!end"
            id="history-more"
            class="w-full"
            variant="outline"
            @click="more()"
          >
            {{ t("transaction.history.nextPage") }}
          </Button>
        </template>
      </div>
    </Transition>
  </ScrollArea>
</template>
