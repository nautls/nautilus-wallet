<script setup lang="ts">
import { h, ref, watch } from "vue";
import { EIP12UnsignedTransaction, SignedInput, SignedTransaction } from "@fleet-sdk/common";
import { ArrowRightIcon, TriangleAlertIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle
} from "@/components/ui/drawer";
import { ToastAction, type ToastIcon, useToast } from "@/components/ui/toast";
import type { NameResolution } from "@/chains/ergo/services/nameService";
import { extractErrorMessage } from "@/common/utils";
import { TOP_SHADOW_LAYER } from "@/composables/useScrollEdges";
import { TransactionBuilderFunction } from "@/types/internal";
import TransactionSign from "./TransactionSign.vue";

interface Props {
  transactionBuilder: TransactionBuilderFunction;
  title?: string;
  /** What signing does beyond what the review shows. */
  notice?: string;
  /** A consequence of signing the user could regret, set apart from the notice to be noticed. */
  warning?: string;
  /** Names the recipients were resolved from, shown next to their addresses. */
  resolutions?: NameResolution[];
  successTitle?: string;
  successIcon?: ToastIcon;
  successDescription?: string;
  /** Leaves out the success toast's link to the transaction in activity. */
  hideActivityLink?: boolean;
}

interface Emits {
  (e: "success", payload: string): void;
  (e: "fail", payload: string): void;
  (e: "refused"): void;
}

const SUCCESS_TOAST_MS = 5000;

const props = defineProps<Props>();
const emit = defineEmits<Emits>();

const router = useRouter();

const { toast, dismiss } = useToast();
const { t } = useI18n();

const transaction = ref<EIP12UnsignedTransaction>();
const opened = ref(true);
const loading = ref(false);

// only the review's own scroll area counts, not inner scrollers like the JSON viewer
const scrolled = ref(false);
function onScroll(event: Event) {
  const target = event.target;
  if (!(target instanceof HTMLElement) || !(event.currentTarget instanceof HTMLElement)) return;
  if (target.parentElement?.parentElement !== event.currentTarget) return;
  scrolled.value = target.scrollTop > 0;
}

watch(
  opened,
  async () => {
    if (!opened.value) return;
    dismiss();
    scrolled.value = false;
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

async function onSuccess(signed: SignedTransaction | SignedInput[]) {
  if (Array.isArray(signed)) return;

  toast({
    title: props.successTitle ?? t("transaction.sign.success"),
    icon: props.successIcon ?? "sent",
    description: props.successDescription,
    duration: SUCCESS_TOAST_MS,
    action: props.hideActivityLink
      ? undefined
      : h(
          ToastAction,
          {
            "data-view-activity": "",
            onClick: () => router.push({ name: "activity", query: { tx: signed.id } }),
            altText: t("transaction.sign.viewInActivity"),
            "aria-label": t("transaction.sign.viewInActivity"),
            class: "size-9 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0"
          },
          { default: () => h(ArrowRightIcon) }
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
    <DrawerContent class="max-h-[90dvh] gap-0 p-0" @scroll.capture.passive="onScroll">
      <DrawerHeader
        :data-shadow="scrolled || undefined"
        :class="['bg-background relative z-10 px-4 pt-6 pb-4', TOP_SHADOW_LAYER]"
      >
        <DrawerTitle>{{ title ?? t("transaction.sign.reviewTx") }}</DrawerTitle>
        <DrawerDescription :id="notice ? 'tx-sign-notice' : undefined">
          {{ notice ?? t("transaction.sign.reviewTxDesc") }}
        </DrawerDescription>
        <p
          v-if="warning"
          id="tx-sign-warning"
          class="text-foreground flex justify-center gap-2 pt-1 text-left text-xs [&>svg]:mt-px [&>svg]:size-3.5 [&>svg]:shrink-0"
        >
          <TriangleAlertIcon class="text-warning" />
          <span>{{ warning }}</span>
        </p>
      </DrawerHeader>

      <TransactionSign
        :transaction="transaction"
        :loading="loading"
        :resolutions="resolutions"
        content-class="py-1"
        @success="onSuccess"
        @fail="onFail"
        @refused="setOpened(false)"
      />
    </DrawerContent>
  </Drawer>
</template>
