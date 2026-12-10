<script setup lang="ts">
import { computed } from "vue";
import { ExternalLinkIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import type { TokenFlag } from "@/stores/assetsStore";
import { AssetIcon, TokenFlagBadge } from "@/components/asset";
import HiddenAmount from "@/components/HiddenAmount.vue";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle
} from "@/components/ui/drawer";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { AssetChange, ChangeKind } from "@/chains/ergo/transaction/historyChange";
import { dbn } from "@/common/bigNumber";
import { useFormat } from "@/composables";
import { useAddressAssets } from "@/composables/useAddressAssets";
import { ERG_DECIMALS } from "@/constants/ergo";
import type { AssetInfo } from "@/types/internal";
import type { TransactionSummary } from "@/types/transactions";
import SignedAmount from "./SignedAmount.vue";
import TxActionButton from "./TxActionButton.vue";

const TX_ID_LENGTH = 15;

const props = defineProps<{
  tx: TransactionSummary;
  kind: ChangeKind;
  changes: (AssetChange & AssetInfo & { flag?: TokenFlag })[];
  confirmations: number;
}>();
const emit = defineEmits<{ cancel: [] }>();
const opened = defineModel<boolean>("open", { required: true });

const app = useAppStore();
const format = useFormat();
const { hasValue, formatValue } = useAddressAssets();
const { t, d, n } = useI18n();

const status = computed(() =>
  t("transaction.history.txState", { count: n(props.confirmations) }, props.confirmations)
);
// whoever sent the funds paid the fee of a tx that only brings some in
const fee = computed(() => {
  const incoming = props.changes.length > 0 && props.changes.every((x) => x.amount.isPositive());
  return props.tx.fee && !incoming ? dbn(props.tx.fee, ERG_DECIMALS) : undefined;
});

function openExplorer() {
  const path = `/transactions/${props.tx.transactionId}`;
  window.open(new URL(path, app.settings.explorerUrl).toString(), "_blank");
}

function focusContent(event: Event) {
  event.preventDefault();
  (event.target as HTMLElement).focus();
}
</script>

<template>
  <Drawer v-model:open="opened">
    <DrawerContent data-tx-details @open-auto-focus="focusContent">
      <DrawerHeader>
        <DrawerTitle>{{
          t(`transaction.history.${confirmations ? "" : "pending."}${kind}`)
        }}</DrawerTitle>
        <DrawerDescription>
          {{
            tx.timestamp
              ? d(tx.timestamp, { dateStyle: "long", timeStyle: "short" })
              : t("transaction.history.unconfirmed")
          }}
        </DrawerDescription>
      </DrawerHeader>

      <ScrollArea v-if="changes.length" type="auto" class="-mx-3 flex flex-col" edge-shadows>
        <ul
          class="flex max-h-[min(14rem,32vh)] flex-col px-3 pb-3"
          :aria-label="t('address.assets')"
        >
          <li
            v-for="asset in changes"
            :key="asset.tokenId"
            data-tx-asset
            class="flex min-h-11 items-center gap-3 text-sm"
          >
            <AssetIcon
              class="size-8 shrink-0 rounded-full"
              :token-id="asset.tokenId"
              :type="asset.metadata?.type"
              aria-hidden="true"
            />
            <span class="flex min-w-0 grow items-center gap-1.5">
              <span class="min-w-0 truncate">{{ format.asset.name(asset) }}</span>
              <TokenFlagBadge v-if="asset.flag" :flag="asset.flag" focusable />
            </span>
            <span class="flex shrink-0 flex-col items-end whitespace-nowrap tabular-nums">
              <HiddenAmount v-if="app.settings.hideBalances" />
              <template v-else>
                <SignedAmount :amount="asset.amount" />
                <span v-if="hasValue(asset)" class="text-muted-foreground text-xs">{{
                  formatValue(asset.value)
                }}</span>
              </template>
            </span>
          </li>
        </ul>
      </ScrollArea>

      <dl
        class="-mx-3 flex flex-col gap-3 border-t px-3 pt-4 text-sm"
        :class="{ '-mt-6': changes.length }"
      >
        <div v-if="tx.timestamp" class="flex justify-between gap-4">
          <dt class="text-muted-foreground">{{ t("transaction.history.status") }}</dt>
          <dd :data-confirmations="confirmations">{{ status }}</dd>
        </div>
        <div v-if="fee" class="flex justify-between gap-4">
          <dt class="text-muted-foreground">{{ t("transaction.sign.networkFee") }}</dt>
          <dd data-tx-fee class="tabular-nums">{{ format.number.namedCurrency(fee, "ERG") }}</dd>
        </div>
        <div class="flex justify-between gap-4">
          <dt class="text-muted-foreground">{{ t("transaction.history.txId") }}</dt>
          <dd class="flex shrink-0 items-center gap-1.5 font-mono text-xs leading-5">
            <span :data-tx-full-id="tx.transactionId" :title="tx.transactionId">{{
              format.string.shorten(tx.transactionId, TX_ID_LENGTH)
            }}</span>
            <CopyButton data-copy-tx-id class="size-3.5" :content="tx.transactionId" />
          </dd>
        </div>
      </dl>

      <DrawerFooter class="gap-4 pt-0">
        <TxActionButton
          v-if="tx.cancelable"
          data-cancel-tx
          variant="outline"
          size="default"
          @click="emit('cancel')"
        >
          {{ t("transaction.history.cancelTitle") }}
        </TxActionButton>
        <div class="flex flex-wrap gap-4">
          <DrawerClose as-child>
            <Button data-close-details class="flex-1" variant="outline">{{
              t("common.close")
            }}</Button>
          </DrawerClose>
          <Button data-open-explorer class="flex-2" variant="outline" @click="openExplorer">
            {{ t("common.openInExplorer") }}
            <ExternalLinkIcon />
          </Button>
        </div>
      </DrawerFooter>
    </DrawerContent>
  </Drawer>
</template>
