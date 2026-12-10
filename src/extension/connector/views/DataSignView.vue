<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { ErgoMessage, MessageType } from "@fleet-sdk/core";
import { hex } from "@fleet-sdk/crypto";
import { useRegle } from "@regle/core";
import { useEventListener } from "@vueuse/core";
import { AlertCircleIcon } from "@lucide/vue";
import type { JsonObject } from "type-fest";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useWalletStore } from "@/stores/walletStore";
import { AddressText } from "@/components/address";
import ActionFooter from "@/components/ActionFooter.vue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { Form, FormField } from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/input";
import { JsonViewer } from "@/components/ui/json-viewer";
import { ScrollArea } from "@/components/ui/scroll-area";
import { signMessage } from "@/chains/ergo/signing";
import { extractErrorMessage } from "@/common/utils";
import { useActivationDelay } from "@/composables/useActivationDelay";
import { usePasswordPrompt } from "@/composables/usePasswordPrompt";
import { NETWORK } from "@/constants/ergo";
import { connectedDAppsDbService } from "@/database/connectedDAppsDbService";
import RequestHeader from "@/extension/connector/components/RequestHeader.vue";
import { AsyncRequest } from "@/extension/connector/rpc/asyncRequestQueue";
import { error, InternalRequest, success } from "@/extension/connector/rpc/protocol";
import { queue } from "@/extension/connector/rpc/uiRpcHandlers";
import { APIErrorCode, SignErrorCode } from "@/types/connector";
import type { SignDataArgs } from "@/types/d.ts/webext-rpc";

const app = useAppStore();
const wallet = useWalletStore();
const { t } = useI18n();

const request = ref<AsyncRequest<SignDataArgs>>();
const password = ref("");
const walletId = ref(0);
const prompt = usePasswordPrompt(
  () => walletId.value,
  () => wallet.name,
  password
);
const activated = useActivationDelay(request);
const messageData = ref<string | JsonObject>();
const messageType = ref<string>();
const encodedMessage = ref<string>();
let ergoMessage: ErgoMessage | undefined;

const isReadonly = computed(() => wallet.type === "readonly");
const isLedger = computed(() => wallet.type === "ledger");
const addressIndex = computed(
  () => wallet.addresses.find((a) => a.script === request.value?.data.address)?.index
);

const detachUnloadListener = useEventListener(window, "beforeunload", refuse);

const { r$ } = useRegle(
  { password },
  {
    password: {
      required: prompt.requiredRule(() => isLedger.value),
      correct: prompt.correctRule()
    }
  },
  { autoDirty: false, lazy: true }
);

onMounted(async () => {
  const req = queue.pop(InternalRequest.SignData);
  if (!req) return;

  const connection = await connectedDAppsDbService.getByOrigin(req.origin);
  if (!connection || !connection.walletId) {
    req.resolve(error(APIErrorCode.Refused, "Unauthorized."));
    closeWindow();
    return;
  }

  request.value = req;
  walletId.value = connection.walletId;

  try {
    ergoMessage = ErgoMessage.fromData(req.data.message, NETWORK);
    messageData.value = decodeMessageData(ergoMessage);
    messageType.value = decodeMessageType(ergoMessage);
    encodedMessage.value = ergoMessage.encode();
  } catch (e) {
    req.resolve(proverError(extractErrorMessage(e)));
    closeWindow();
  }
});

function decodeMessageData(message: ErgoMessage) {
  const data = message.getData();

  if (!data) return "";
  if (message.type === MessageType.String) return data as string;
  if (message.type === MessageType.Json) return data as JsonObject;
  return hex.encode(data as Uint8Array);
}

function decodeMessageType(message: ErgoMessage) {
  switch (message.type) {
    case MessageType.String:
      return t("connector.signData.dataType.text");
    case MessageType.Json:
      return t("connector.signData.dataType.json");
    case MessageType.Hash:
      return t("connector.signData.dataType.hash");
    case MessageType.Binary:
    default:
      return t("connector.signData.dataType.binary");
  }
}

watch(
  () => app.loading,
  (loading) => setWallet(loading, walletId.value),
  { immediate: true }
);

watch(
  () => walletId.value,
  (walletId) => setWallet(app.loading, walletId),
  { immediate: true }
);

function setWallet(loading: boolean, walletId: number) {
  if (loading || !walletId) return;
  wallet.load(walletId);
}

async function sign() {
  if (isReadonly.value || isLedger.value || !request.value || !ergoMessage) return;
  if (!(await r$.$validate()).valid) return;

  try {
    const proof = await signMessage(
      ergoMessage,
      [request.value.data.address],
      walletId.value,
      prompt.passwordOrSession(password.value)
    );

    if (!proof) throw new Error(t("wallet.emptyProof"));
    request.value.resolve(success(proof));
    closeWindow();
  } catch (e) {
    if (!(await prompt.handleError(e, r$.password))) {
      request.value.resolve(proverError(extractErrorMessage(e)));
      closeWindow();
    }
  }
}

function proverError(message: string) {
  return error(SignErrorCode.ProofGeneration, message);
}

function cancel() {
  refuse();
  closeWindow();
}

function closeWindow() {
  detachUnloadListener();
  window.close();
}

function refuse() {
  if (!request.value) return;
  request.value.resolve(error(APIErrorCode.Refused, "User rejected."));
}
</script>

<template>
  <div class="flex min-h-0 grow flex-col">
    <RequestHeader
      i18n-keypath="connector.signData.header"
      :favicon="request?.favicon"
      :origin="request?.origin"
    />

    <ScrollArea type="hover" class="min-h-0 grow" hide-outline>
      <div class="flex flex-col gap-4 px-4 py-1">
        <Card v-if="request?.data.address">
          <CardHeader>
            <CardTitle>
              {{ t("connector.signData.signingAddress") }}
              <span
                v-if="addressIndex !== undefined"
                data-address-index
                class="text-muted-foreground font-normal tabular-nums"
                >{{ t("address.label.index", { index: addressIndex }) }}</span
              >
            </CardTitle>
            <CardDescription class="text-xs">
              <AddressText data-signing-address :address="request.data.address" />
              <CopyButton :content="request.data.address" class="ml-1.5 size-2.5" />
            </CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{{ messageType }}</CardTitle>
            <CardDescription class="text-xs break-all">{{ encodedMessage }}</CardDescription>
          </CardHeader>

          <CardContent class="flex flex-col">
            <div v-if="typeof messageData === 'string'" class="font-mono text-xs break-all">
              {{ messageData }}
            </div>

            <JsonViewer v-else :data="messageData" class="-mx-2" />
          </CardContent>
        </Card>
      </div>
    </ScrollArea>

    <ActionFooter>
      <Alert v-if="isReadonly || isLedger" variant="destructive">
        <AlertCircleIcon class="size-5" />
        <AlertTitle v-if="isReadonly">{{ t("wallet.readonlyWallet") }}</AlertTitle>
        <AlertTitle v-else-if="isLedger">{{ t("wallet.ledgerWallet") }}</AlertTitle>
        <AlertDescription>{{ t("wallet.cantSignData") }}</AlertDescription>
      </Alert>

      <Form v-else-if="!prompt.unlocked" @submit="sign">
        <FormField :validation="r$.password">
          <PasswordInput
            v-model="password"
            :placeholder="prompt.label"
            type="password"
            @blur="r$.password.$touch()"
          />
        </FormField>
      </Form>

      <div class="flex flex-row gap-3">
        <Button class="flex-1" variant="outline" size="lg" @click="cancel">{{
          t("common.cancel")
        }}</Button>
        <Button
          class="flex-2"
          size="lg"
          :disabled="isReadonly || isLedger || !activated"
          @click="sign"
          >{{ t("common.sign") }}</Button
        >
      </div>
    </ActionFooter>
  </div>
</template>
