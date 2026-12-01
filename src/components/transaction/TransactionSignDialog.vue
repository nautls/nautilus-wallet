<script setup lang="ts">
import { h, ref, watch } from "vue";
import { EIP12UnsignedTransaction, SignedInput, SignedTransaction } from "@fleet-sdk/common";
import { ExternalLinkIcon, InfoIcon, TriangleAlertIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle
} from "@/components/ui/drawer";
import { ToastAction, useToast } from "@/components/ui/toast";
import { extractErrorMessage } from "@/common/utils";
import { TransactionBuilderFunction } from "@/types/internal";
import TransactionSign from "./TransactionSign.vue";

interface Props {
  transactionBuilder: TransactionBuilderFunction;
  /** What signing does beyond what the review shows. */
  notice?: string;
  /** A consequence of signing the user could regret, set apart from the notice to be noticed. */
  warning?: string;
  /** Names the user typed, keyed by the address each one resolved to. */
  addressNames?: Record<string, string>;
  /** Runs once the user confirms, right before signing. Signing stops if it throws. */
  beforeSign?: () => Promise<void>;
}

interface Emits {
  (e: "success", payload: string): void;
  (e: "fail", payload: string): void;
  (e: "refused"): void;
}

const SUCCESS_TOAST_MS = 3000;

const props = defineProps<Props>();
const emit = defineEmits<Emits>();

const app = useAppStore();

const { toast, dismiss } = useToast();
const { t } = useI18n();

const transaction = ref<EIP12UnsignedTransaction>();
const opened = ref(true);
const loading = ref(false);

watch(
  opened,
  async () => {
    if (!opened.value) return;
    dismiss();
    transaction.value = await buildTransaction();
  },
  { immediate: true }
);

async function buildTransaction() {
  try {
    loading.value = true;
    return await props.transactionBuilder();
  } catch (e) {
    const errorMessage = extractErrorMessage(e);
    toast({
      title: t("transaction.sign.buildError"),
      description: errorMessage,
      variant: "destructive"
    });

    emit("fail", errorMessage);
    setOpened(false);
  } finally {
    loading.value = false;
  }
}

function openExplorer(txId: string) {
  const url = new URL(`/transactions/${txId}`, app.settings.explorerUrl).toString();
  window.open(url, "_blank");
}

async function onSuccess(signed: SignedTransaction | SignedInput[]) {
  if (Array.isArray(signed)) return;

  toast({
    title: t("transaction.sign.success"),
    icon: "sent",
    duration: SUCCESS_TOAST_MS,
    action: h(
      ToastAction,
      {
        onClick: () => openExplorer(signed.id),
        altText: t("common.openInExplorer"),
        class: "size-9 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
      },
      { default: () => h(ExternalLinkIcon) }
    )
  });

  emit("success", signed.id);
  setOpened(false);
}

function onFail(errorMessage: string) {
  toast({
    title: t("transaction.sign.signError"),
    description: errorMessage,
    variant: "destructive"
  });

  emit("fail", errorMessage);
  setOpened(false);
}

function handleOpenUpdates(open: boolean) {
  if (!open) emit("refused");
}

function setOpened(open: boolean) {
  opened.value = open;
}

defineExpose({ open: () => setOpened(true), close: () => setOpened(false) });
</script>

<template>
  <Drawer v-model:open="opened" @update:open="handleOpenUpdates">
    <DrawerContent class="max-h-[90vh] gap-0 p-0">
      <DrawerHeader v-once class="px-4 pt-6">
        <DrawerTitle>{{ t("transaction.sign.reviewTx") }}</DrawerTitle>
        <DrawerDescription>{{ t("transaction.sign.reviewTxDesc") }}</DrawerDescription>
      </DrawerHeader>

      <div v-if="notice || warning" class="flex flex-col gap-2 px-4 pt-4">
        <Alert v-if="notice" id="tx-sign-notice">
          <InfoIcon />
          <AlertDescription>{{ notice }}</AlertDescription>
        </Alert>
        <Alert v-if="warning" id="tx-sign-warning" class="border-warning [&>svg]:text-warning">
          <TriangleAlertIcon />
          <AlertDescription>{{ warning }}</AlertDescription>
        </Alert>
      </div>

      <TransactionSign
        :transaction="transaction"
        :loading="loading"
        :address-names="props.addressNames"
        :before-sign="props.beforeSign"
        @success="onSuccess"
        @fail="onFail"
        @refused="setOpened(false)"
      />
    </DrawerContent>
  </Drawer>
</template>
