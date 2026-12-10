<script setup lang="ts">
import { computed, HTMLAttributes, nextTick, ref, useTemplateRef, watch } from "vue";
import {
  AddressType,
  EIP12UnsignedTransaction,
  SignedInput,
  SignedTransaction
} from "@fleet-sdk/common";
import { useRegle } from "@regle/core";
import { DeviceError, RETURN_CODE } from "ledger-ergo-js";
import { AlertCircleIcon, Loader2Icon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { useWalletStore } from "@/stores/walletStore";
import {
  AddressText,
  CollapsibleAddress,
  EnteredNameNotice,
  NameServiceTrigger
} from "@/components/address";
import type { AssetSignIconVariants } from "@/components/asset";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyButton } from "@/components/ui/copy-button";
import { Form, FormField } from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/input";
import { JsonViewer } from "@/components/ui/json-viewer";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import type { NameResolution } from "@/chains/ergo/services/nameService";
import { submitTransaction } from "@/chains/ergo/services/hergmesService";
import { signTransaction } from "@/chains/ergo/signing";
import { OutputSummary, TransactionSummary } from "@/chains/ergo/transaction/summary";
import { log } from "@/common/logger";
import { cn, extractErrorMessage } from "@/common/utils";
import { InputSigners } from "@/types/connector";
import { useActivationDelay } from "@/composables/useActivationDelay";
import { usePasswordPrompt } from "@/composables/usePasswordPrompt";
import { DONATION_ADDRESS } from "@/constants/ergo";
import ActionFooter from "../ActionFooter.vue";
import { TransactionEntry } from ".";
import LedgerDevice from "../LedgerDevice.vue";

interface Props {
  transaction?: EIP12UnsignedTransaction;
  inputsToSign?: number[];
  signers?: InputSigners;
  walletId?: number;
  loading?: boolean;
  broadcast?: boolean;
  resolutions?: NameResolution[];
  class?: HTMLAttributes["class"];
  contentClass?: HTMLAttributes["class"];
}

interface Emits {
  (e: "success", payload: SignedTransaction | SignedInput[]): void;
  (e: "fail", payload: string): void;
  (e: "refused"): void;
}

const props = withDefaults(defineProps<Props>(), {
  broadcast: true,
  transaction: undefined,
  inputsToSign: undefined,
  signers: undefined,
  walletId: undefined,
  resolutions: () => []
});

const emit = defineEmits<Emits>();

const app = useAppStore();
const wallet = useWalletStore();
const password = ref("");
const targetWalletId = computed(() => props.walletId ?? wallet.id);
const prompt = usePasswordPrompt(
  () => targetWalletId.value,
  () => wallet.name,
  password
);
const activated = useActivationDelay(() => (props.loading ? undefined : props.transaction));
const assets = useAssetsStore();

const { t, locale } = useI18n();

const pwdInput = useTemplateRef("pwd-input");
const ledgerDevice = useTemplateRef("ledger-device");

const hasBurnAgreement = ref(false);
const signing = ref(false);
const failedBroadcast = ref<{ transaction: SignedTransaction; message: string }>();

watch(
  () => props.transaction,
  () => (failedBroadcast.value = undefined)
);

const isLedger = computed(() => wallet.type === "ledger");
const isReadonly = computed(() => wallet.type === "readonly");
const canSign = computed(
  () =>
    props.transaction &&
    !props.loading &&
    !wallet.loading &&
    (props.walletId === undefined || wallet.id === props.walletId) &&
    !isReadonly.value && // Can't sign with read-only wallets
    (!summary.value?.burning || (summary.value?.burning && hasBurnAgreement.value)) // Must agree to burn, if burning
);

const summary = computed((): TransactionSummary | undefined => {
  if (
    props.loading ||
    wallet.loading ||
    (props.walletId !== undefined && wallet.id !== props.walletId) ||
    !wallet.addresses.length ||
    !props.transaction
  ) {
    return;
  }

  return new TransactionSummary(
    props.transaction,
    wallet.addresses.map((a) => a.script),
    assets.metadata
  );
});

const walletChange = computed(() => {
  const leaving = summary.value?.totalLeaving ?? [];
  const entering = summary.value?.totalIncoming ?? [];
  if (!leaving.length && !entering.length) return;

  if (leaving.length && entering.length) {
    return {
      title: t("transaction.sign.totalChange"),
      type: "swap" as const,
      assets: [...leaving, ...entering],
      swapIndex: leaving.length
    };
  }

  return leaving.length
    ? { title: t("transaction.sign.totalOutput"), type: "negative" as const, assets: leaving }
    : { title: t("transaction.sign.totalInput"), type: "positive" as const, assets: entering };
});

function getOutputTitle(output: OutputSummary): string {
  if (output.knownContract) {
    const name = t(`transaction.sign.contracts.${output.knownContract}`);
    if (output.contractFlow === "swap") return t("transaction.sign.swappingWithNamed", { name });
    if (output.contractFlow === "withdrawal") {
      return t("transaction.sign.withdrawingFromNamed", { name });
    }
    if (output.contractFlow === "update") return t("transaction.sign.updatingNamed", { name });
    return t("transaction.sign.sendingToNamed", { name });
  }

  if (output.contractFlow === "swap") {
    return t("transaction.sign.swappingWithContract");
  } else if (output.contractFlow === "withdrawal") {
    return t("transaction.sign.withdrawingFromContract");
  } else if (output.contractFlow === "update") {
    return t("transaction.sign.updatingContract");
  } else if (output.isReceiving) {
    return t("transaction.sign.sendingToYourAddress");
  } else if (output.receiver === DONATION_ADDRESS) {
    return t("transaction.sign.donatingToNautilus");
  } else if (output.receiverAddressType === AddressType.P2S) {
    return t("transaction.sign.sendingToContract");
  } else if (output.receiverAddressType === AddressType.P2SH) {
    return t("transaction.sign.sendingToScriptHash");
  } else {
    return t("transaction.sign.sendingToExternalAddress");
  }
}

const outputCards = computed(() => {
  const tx = summary.value;
  if (!tx) return [];

  return [
    ...tx.sending.map((output) => ({ output, receiving: false })),
    ...tx.receiving.map((output) => ({ output, receiving: true }))
  ];
});

function getOutputType(output: OutputSummary): AssetSignIconVariants["variant"] {
  if (output.contractFlow === "withdrawal") return output.releasesToWallet ? "positive" : "equal";
  if (output.contractFlow === "update") return "equal";
  if (output.contractFlow === "swap") return "swap";
  return output.isReceiving ? "positive" : "negative";
}

/** Own addresses are already named by their index, which a third-party name can't improve on. */
function resolutionsOf(output: OutputSummary): NameResolution[] {
  if (output.isReceiving) return [];
  return props.resolutions.filter((r) => r.address === output.receiver);
}

function namePartsOf(output: OutputSummary) {
  const names = [...new Set(resolutionsOf(output).map((r) => r.name))];
  return new Intl.ListFormat(locale.value, { type: "conjunction" }).formatToParts(names);
}

function servicesOf(output: OutputSummary): NameResolution["service"][] {
  const services = resolutionsOf(output).map((r) => [r.service.origin, r.service] as const);
  return [...new Map(services).values()];
}

function ownIndexOf(output: OutputSummary): number | undefined {
  return wallet.addresses.find((a) => a.script === output.receiver)?.index;
}

function isP2S(output: OutputSummary): boolean {
  return output.receiverAddressType === AddressType.P2S;
}

/** External recipients stay in full to be checked, as own addresses on Ledger, which shows them. */
function isCollapsible(output: OutputSummary): boolean {
  return isP2S(output) || (output.isReceiving && !isLedger.value);
}

async function sign() {
  if (!canSign.value || !props.transaction) return;

  const { valid } = await r$.$validate();
  if (!valid) return;

  try {
    signing.value = true;

    if (isLedger.value) {
      const ready = await ledgerDevice.value?.openErgoApp();
      if (!ready) return;
    }

    const signed = await signTransaction({
      transaction: props.transaction,
      password: prompt.passwordOrSession(password.value),
      inputsToSign: props.inputsToSign,
      signers: props.signers,
      stateCallback: ledgerDevice.value?.setState
    });

    if (!signed) throw new Error(t("wallet.emptyProof"));

    if (props.broadcast && !Array.isArray(signed) /* only broadcast full transactions */) {
      await broadcastTransaction(signed);
    } else {
      emit("success", signed);
    }

    // clear password after signing
    password.value = "";
    r$.$reset();
  } catch (e) {
    if (await prompt.handleError(e, r$.password)) {
      // a disabled input can't take focus, so re-enable it and wait for the render first
      signing.value = false;
      await nextTick();
      pwdInput.value?.input?.$el.focus();
      return;
    } else if (e instanceof DeviceError) {
      if (e.code === RETURN_CODE.DENIED || e.code === RETURN_CODE.GLOBAL_ACTION_REFUSED) {
        emit("refused");
        return;
      } else if (
        e.code === RETURN_CODE.GLOBAL_LOCKED_DEVICE ||
        e.code === RETURN_CODE.GLOBAL_PIN_NOT_SET
      ) {
        ledgerDevice.value?.setState({ label: t("device.isLocked"), type: "locked" });
        return;
      }
    }

    log.error(e);
    emit("fail", extractErrorMessage(e));
  } finally {
    signing.value = false;
  }
}

async function broadcastTransaction(transaction: SignedTransaction) {
  try {
    failedBroadcast.value = undefined;
    await submitTransaction(transaction);
    emit("success", transaction);
  } catch (e) {
    log.error(e);
    failedBroadcast.value = { transaction, message: extractErrorMessage(e) };
  }
}

async function retryBroadcast() {
  if (!failedBroadcast.value) return;

  try {
    signing.value = true;
    await broadcastTransaction(failedBroadcast.value.transaction);
  } finally {
    signing.value = false;
  }
}

const { r$ } = useRegle(
  { password },
  {
    password: {
      required: prompt.requiredRule(() => isLedger.value),
      correct: prompt.correctRule()
    }
  },
  { autoDirty: false }
);
</script>

<template>
  <ScrollArea type="hover" :class="cn('h-[100vh]', props.class)" hide-outline>
    <div :class="cn('flex flex-col gap-4 p-4 text-sm', props.contentClass)">
      <template v-if="loading">
        <TransactionEntry v-for="i in 4" :key="i" loading :assets="[]" />
      </template>

      <template v-else-if="summary">
        <TransactionEntry
          v-if="summary.burning"
          :assets="summary.burning"
          type="burn"
          variant="destructive"
        >
          <p v-once>{{ t("transaction.sign.burning") }}</p>
          <template #subheader>
            <span class="text-destructive-foreground/80" v-once>
              {{ t("transaction.sign.burningDesc") }}
            </span>
          </template>
        </TransactionEntry>

        <TransactionEntry
          v-if="walletChange"
          data-wallet-change
          signed
          prominent
          :assets="walletChange.assets"
          :type="walletChange.type"
          :swap-index="walletChange.swapIndex"
        >
          {{ walletChange.title }}
        </TransactionEntry>

        <Separator :label="t('transaction.sign.details')" class="my-1" />

        <TransactionEntry
          v-for="({ output, receiving }, index) in outputCards"
          :key="index"
          data-output
          :assets="output.assets"
          :type="receiving ? 'equal' : getOutputType(output)"
          :swap-index="output.swapIndex"
          :data-contract-flow="output.contractFlow"
          :data-receiving="receiving || undefined"
          class="shadow-none"
        >
          <p
            v-if="resolutionsOf(output).length"
            data-output-names
            class="flex flex-wrap items-center gap-x-1.5 gap-y-1 wrap-anywhere"
          >
            <i18n-t
              keypath="transaction.sign.sendingToNamed"
              tag="span"
              scope="global"
              class="min-w-0"
            >
              <!-- names are isolated, as direction characters in them could reorder the title -->
              <template #name
                ><template v-for="(part, i) in namePartsOf(output)" :key="i"
                  ><bdi v-if="part.type === 'element'">{{ part.value }}</bdi
                  ><template v-else>{{ part.value }}</template></template
                ></template
              >
            </i18n-t>
            <NameServiceTrigger
              v-for="service in servicesOf(output)"
              :key="service.origin"
              :service="service"
              side="top"
            />
          </p>
          <p v-else>
            {{ receiving ? t("transaction.sign.arrivingAtYourAddress") : getOutputTitle(output) }}
            <span
              v-if="ownIndexOf(output) !== undefined"
              data-address-index
              class="text-muted-foreground font-normal tabular-nums"
              >{{ t("address.label.index", { index: ownIndexOf(output) }) }}</span
            >
          </p>
          <template #subheader>
            <div data-output-recipient class="flex flex-col gap-1">
              <CollapsibleAddress
                v-if="isCollapsible(output)"
                :address="output.receiver"
                :script-hash="isP2S(output) ? output.scriptHash : undefined"
                :show-hash="isLedger"
              />
              <p v-else>
                <AddressText data-output-address :address="output.receiver" />
                <CopyButton :content="output.receiver" class="ml-1.5 size-2.5" />
              </p>
              <EnteredNameNotice
                v-for="(resolution, i) in resolutionsOf(output)"
                :key="i"
                :resolution="resolution"
              />
            </div>
          </template>
        </TransactionEntry>

        <TransactionEntry
          v-if="summary.serviceFee.length"
          data-service-fee
          :assets="summary.serviceFee"
          type="negative"
          class="shadow-none"
        >
          {{ t("transaction.sign.serviceFee") }}
          <template #subheader>
            <p>
              <AddressText data-output-address :address="summary.serviceFeeAddress" />
              <CopyButton :content="summary.serviceFeeAddress" class="ml-1.5 size-2.5" />
            </p>
          </template>
        </TransactionEntry>

        <TransactionEntry
          v-if="summary.feeAssets.length"
          data-network-fee
          :assets="summary.feeAssets"
          type="negative"
          class="shadow-none"
        >
          {{ t("transaction.sign.networkFee") }}
        </TransactionEntry>

        <JsonViewer v-if="app.settings.devMode" :data="props.transaction" />
      </template>
    </div>
  </ScrollArea>

  <ActionFooter>
    <div v-if="summary?.burning" class="flex items-center gap-2">
      <Checkbox id="burn" v-model="hasBurnAgreement" />
      <label
        for="burn"
        class="text-sm leading-none font-medium peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
        v-once
      >
        {{ t("transaction.sign.burningConfirm") }}
      </label>
    </div>

    <Alert v-if="isReadonly" variant="destructive">
      <AlertCircleIcon class="size-5" />
      <AlertTitle>{{ t("wallet.readonlyWallet") }}</AlertTitle>
      <AlertDescription>{{ t("wallet.cantSignTx") }}</AlertDescription>
    </Alert>

    <Alert v-else-if="failedBroadcast" id="tx-broadcast-error" variant="destructive">
      <AlertCircleIcon class="size-5" />
      <AlertTitle>{{ t("transaction.sign.broadcastError") }}</AlertTitle>
      <AlertDescription class="wrap-break-word">{{ failedBroadcast.message }}</AlertDescription>
    </Alert>

    <LedgerDevice v-else-if="isLedger" ref="ledger-device" />

    <Form v-else-if="!prompt.unlocked" @submit="sign">
      <FormField :validation="r$.password">
        <PasswordInput
          ref="pwd-input"
          v-model="password"
          :placeholder="prompt.label"
          :disabled="loading || signing || !canSign"
          class="w-full"
          @blur="r$.password.$touch()"
        />
      </FormField>
    </Form>

    <div class="flex flex-row gap-3">
      <Button
        class="flex-1"
        variant="outline"
        size="lg"
        :disabled="loading || signing"
        @click="emit('refused')"
        >{{ t("common.cancel") }}</Button
      >
      <Button
        v-if="failedBroadcast"
        id="tx-broadcast-retry"
        class="flex-2"
        size="lg"
        :disabled="signing"
        @click="retryBroadcast"
      >
        <Loader2Icon v-if="signing" class="animate-spin" />
        <template v-else>{{ t("common.tryAgain") }}</template>
      </Button>
      <Button
        v-else
        class="flex-2"
        size="lg"
        :disabled="loading || signing || !canSign || !activated"
        @click="sign"
      >
        <Loader2Icon v-if="signing" class="animate-spin" />
        <template v-else>{{ t("common.sign") }}</template>
      </Button>
    </div>
  </ActionFooter>
</template>
