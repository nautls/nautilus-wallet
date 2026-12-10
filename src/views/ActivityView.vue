<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import {
  ArrowDownLeftIcon,
  ArrowUpDownIcon,
  ArrowUpRightIcon,
  ClockIcon,
  EqualIcon
} from "@lucide/vue";
import { useIntervalFn } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { useChainStore } from "@/stores/chainStore";
import { AssetIcon, AssetIconStack, SwapIcon, TokenFlagBadge } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import {
  SignedAmount,
  TransactionDetailsDrawer,
  TransactionSignDialog
} from "@/components/transaction";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { createRBFCancellationTransaction } from "@/chains/ergo/transaction/builder";
import { summarizeChanges } from "@/chains/ergo/transaction/historyChange";
import { dbn } from "@/common/bigNumber";
import { datePeriod } from "@/common/datePeriod";
import { useFormat, useProgrammaticDialog } from "@/composables";
import { useAddressAssets } from "@/composables/useAddressAssets";
import { useTxHistory } from "@/composables/useTxHistory";
import { ERG_DECIMALS, ERG_TOKEN_ID } from "@/constants/ergo";
import type { TransactionSummary } from "@/types/transactions";

const KIND_ICONS = {
  received: ArrowDownLeftIcon,
  sent: ArrowUpRightIcon,
  swapped: SwapIcon,
  mixed: ArrowUpDownIcon,
  noChange: EqualIcon
};

type Row = ReturnType<typeof row>;

const format = useFormat();
const { hasValue, formatValue } = useAddressAssets();
const { open: openTransactionSignDialog } = useProgrammaticDialog(TransactionSignDialog);

const assets = useAssetsStore();
const chain = useChainStore();
const app = useAppStore();
const { items, loading, available, failed, end, more, retry, chainedOn } = useTxHistory();
const { t, d } = useI18n();
const route = useRoute();
const router = useRouter();

const now = ref(Date.now());
useIntervalFn(() => (now.value = Date.now()), 60_000);
const today = computed(() => new Date(now.value).setHours(0, 0, 0, 0));

const rows = computed(() => items.value.map(row));
const groups = computed(() => {
  const result: { key: string; label: string; rows: Row[] }[] = [];

  for (const row of rows.value) {
    const { key, label } = groupOf(row.tx);
    let group = result.at(-1);
    if (group?.key !== key) {
      group = { key, label, rows: [] };
      result.push(group);
    }
    group.rows.push(row);
  }

  return result;
});

/** The group whose header is stuck under the app header, which it hides along with its shadow. */
const stuckGroup = ref<string>();

function onScroll(event: Event) {
  if (!(event.target instanceof HTMLElement)) return;

  const top = event.target.getBoundingClientRect().top;
  const stuck = [...event.target.querySelectorAll<HTMLElement>("[data-tx-group]")].find((el) => {
    const rect = el.getBoundingClientRect();
    return rect.top < top && rect.bottom > top;
  });
  stuckGroup.value = stuck?.dataset.txGroup;
}

const detailsOpen = ref(false);
/** Kept while the drawer closes, and when a tx leaves the list with its details open. */
const details = shallowRef<Row>();

watch(rows, (rows) => {
  const id = details.value?.tx.transactionId;
  if (!id || !detailsOpen.value) return;

  const current = rows.find((x) => x.tx.transactionId === id);
  if (current) details.value = current;
  else detailsOpen.value = false;
});

// a just-sent tx is listed only once the relay's mempool has it
watch(
  [() => route.query.tx, rows],
  ([txId, rows]) => {
    if (typeof txId !== "string") return;

    const linked = rows.find((x) => x.tx.transactionId === txId);
    if (!linked) return;

    openDetails(linked);
    router.replace({ query: { ...route.query, tx: undefined } });
  },
  { immediate: true }
);

watch(
  items,
  (items) => {
    const tokenIds = items.flatMap((x) => [...x.delta.tokens.keys()]);
    if (tokenIds.length > 0) assets.loadMetadata(tokenIds);
  },
  { immediate: true }
);

function row(tx: TransactionSummary) {
  const changes = [...tx.delta.tokens].map(([tokenId, amount]) => change(tokenId, amount));
  if (tx.delta.nanoErgs !== 0n) changes.push(change(ERG_TOKEN_ID, tx.delta.nanoErgs));
  const summary = summarizeChanges(changes, dbn(tx.fee ?? 0n, ERG_DECIMALS));

  return {
    ...summary,
    tx,
    othersFlag: summary.others.some((x) => x.flag === "scam")
      ? "scam"
      : summary.others.find((x) => x.flag)?.flag,
    changes: summary.main ? [summary.main, ...changes.filter((x) => x !== summary.main)] : changes
  };
}

function change(tokenId: string, rawAmount: bigint) {
  const metadata = assets.metadata.get(tokenId);
  const amount = dbn(rawAmount, metadata?.decimals);
  const value = amount.abs().times(assets.ergRate(tokenId));
  return { tokenId, metadata, amount, value, flag: assets.flagOf(tokenId) };
}

function confirmationsOf({ height }: TransactionSummary): number {
  return height === undefined ? 0 : Math.max(chain.height - height + 1, 1);
}

function shortId(txId: string): string {
  return format.string.shorten(txId, 7, "none");
}

function groupOf({ timestamp }: TransactionSummary): { key: string; label: string } {
  if (!timestamp) return { key: "pending", label: t("transaction.history.txState", 0) };

  const date = new Date(timestamp);
  const period = datePeriod(date, new Date(today.value));
  if (period !== "month") return { key: period, label: t(`transaction.history.${period}`) };

  const sameYear = date.getFullYear() === new Date(today.value).getFullYear();
  return {
    key: `${date.getFullYear()}-${date.getMonth()}`,
    label: d(date, sameYear ? { month: "long" } : { month: "long", year: "numeric" })
  };
}

function kindLabel({ tx, kind }: Row): string {
  return t(`transaction.history.${tx.height === undefined ? "pending." : ""}${kind}`);
}

/** Only what the group's label leaves out. */
function timeLabel({ timestamp }: TransactionSummary): string {
  if (!timestamp) return t("transaction.history.unconfirmed");

  const date = new Date(timestamp);
  switch (datePeriod(date, new Date(today.value))) {
    case "today":
    case "yesterday":
      return d(date, { timeStyle: "short" });
    case "lastDays":
      return d(date, { weekday: "short", hour: "numeric", minute: "numeric" });
    default:
      return d(date, { month: "short", day: "numeric", hour: "numeric", minute: "numeric" });
  }
}

function openDetails(row: Row) {
  details.value = row;
  detailsOpen.value = true;
}

function cancelTransaction(tx: TransactionSummary) {
  detailsOpen.value = false;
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
  <ScrollArea type="scroll" @scroll.capture.passive="onScroll">
    <Transition name="slide-up" appear>
      <div class="flex flex-col gap-4 px-4 pb-4" :class="{ 'pt-4': !groups.length && !loading }">
        <div v-if="groups.length || loading" class="flex flex-col">
          <section v-for="group in groups" :key="group.key" :data-tx-group="group.key">
            <h2
              class="bg-background text-muted-foreground sticky top-0 z-10 -mx-4 px-7 pt-4 pb-1 text-xs font-medium first-letter:uppercase after:pointer-events-none after:absolute after:inset-0 after:opacity-0 after:shadow-sm after:transition-opacity after:duration-200 data-shadow:after:opacity-100 dark:after:shadow-[0_1px_0_var(--border),0_4px_12px_-2px_rgb(0_0_0/0.6)]"
              :data-shadow="stuckGroup === group.key || undefined"
            >
              {{ group.label }}
            </h2>

            <ol class="flex flex-col">
              <li
                v-for="item in group.rows"
                :key="item.tx.transactionId"
                :data-tx-id="item.tx.transactionId"
              >
                <button
                  type="button"
                  data-open-tx
                  aria-haspopup="dialog"
                  class="hover:bg-accent dark:hover:bg-accent/50 focus-visible:ring-ring/50 flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors outline-none focus-visible:ring-3"
                  @click="openDetails(item)"
                >
                  <span aria-hidden="true" class="relative size-9 shrink-0">
                    <AssetIcon
                      v-if="item.main"
                      class="size-9 rounded-full"
                      :token-id="item.main.tokenId"
                      :type="item.main.metadata?.type"
                    />
                    <span
                      v-else
                      class="bg-muted text-muted-foreground flex size-9 items-center justify-center rounded-full"
                    >
                      <EqualIcon class="size-4" />
                    </span>

                    <span v-if="item.main" class="absolute -right-1 -bottom-1 size-4.5">
                      <span
                        v-if="item.tx.height === undefined"
                        class="bg-warning/40 motion-safe:animate-ripple absolute inset-0 rounded-full"
                      />
                      <span
                        class="border-background relative flex size-full items-center justify-center rounded-full border-2"
                        :class="
                          item.tx.height === undefined
                            ? 'bg-warning text-warning-foreground'
                            : item.kind === 'received'
                              ? 'bg-success text-success-foreground'
                              : 'bg-secondary text-secondary-foreground'
                        "
                      >
                        <component :is="KIND_ICONS[item.kind]" class="size-2.5 stroke-3" />
                      </span>
                    </span>
                  </span>

                  <span class="flex shrink-0 flex-col gap-0.5">
                    <span>{{ kindLabel(item) }}</span>
                    <span
                      class="text-xs"
                      :class="
                        item.tx.height === undefined
                          ? 'text-warning-text font-medium'
                          : 'text-muted-foreground'
                      "
                      :data-confirmations="confirmationsOf(item.tx)"
                    >
                      {{ timeLabel(item.tx) }}
                    </span>
                  </span>

                  <span v-if="item.main" class="flex min-w-0 grow flex-col items-end gap-0.5">
                    <span class="flex max-w-full items-center gap-1">
                      <HiddenAmount v-if="app.settings.hideBalances" />
                      <SignedAmount v-else :amount="item.main.amount" />
                      <span class="min-w-0 truncate">{{ format.asset.name(item.main) }}</span>
                      <TokenFlagBadge v-if="item.main.flag" :flag="item.main.flag" />
                    </span>

                    <span
                      class="text-muted-foreground flex max-w-full items-center gap-1 text-xs tabular-nums"
                    >
                      <template v-if="item.others.length === 1">
                        <HiddenAmount v-if="app.settings.hideBalances" />
                        <SignedAmount v-else :amount="item.others[0].amount" />
                        <span class="min-w-0 truncate">{{
                          format.asset.name(item.others[0])
                        }}</span>
                      </template>
                      <AssetIconStack
                        v-else-if="item.others.length"
                        class="text-[11px] leading-4"
                        :assets="item.others"
                      />
                      <template v-else-if="hasValue(item.main) && !app.settings.hideBalances">
                        {{ formatValue(item.main.value) }}
                      </template>
                      <TokenFlagBadge v-if="item.othersFlag" :flag="item.othersFlag" />
                    </span>
                  </span>
                </button>
              </li>
            </ol>
          </section>

          <div v-if="loading" aria-hidden="true">
            <Skeleton v-if="!items.length" class="mx-3 mt-4.5 mb-1.5 h-3 w-13" />
            <ol class="flex flex-col">
              <li
                v-for="i in items.length ? 1 : 8"
                :key="`skeleton-${i}`"
                class="flex items-center gap-3 px-3 py-2.5"
              >
                <Skeleton class="size-9 shrink-0 rounded-full" />
                <div class="flex grow flex-col gap-0.5">
                  <Skeleton class="my-0.75 h-3.5 w-14.5" />
                  <Skeleton class="my-0.5 h-3 w-21" />
                </div>
                <div class="flex flex-col items-end gap-0.5">
                  <Skeleton class="my-0.75 h-3.5 w-21" />
                  <Skeleton class="my-0.5 h-3 w-8" />
                </div>
              </li>
            </ol>
          </div>
        </div>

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

  <TransactionDetailsDrawer
    v-if="details"
    v-model:open="detailsOpen"
    :tx="details.tx"
    :kind="details.kind"
    :changes="details.changes"
    :confirmations="confirmationsOf(details.tx)"
    @cancel="cancelTransaction(details.tx)"
  />
</template>
