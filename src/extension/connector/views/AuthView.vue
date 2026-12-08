<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRegle } from "@regle/core";
import { useEventListener } from "@vueuse/core";
import { AlertCircleIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { useAppStore } from "@/stores/appStore";
import { useWalletStore } from "@/stores/walletStore";
import { AddressText } from "@/components/address";
import ActionFooter from "@/components/ActionFooter.vue";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormField } from "@/components/ui/form";
import { PasswordInput } from "@/components/ui/input";
import { signAuthMessage } from "@/chains/ergo/signing";
import { useActivationDelay } from "@/composables/useActivationDelay";
import { usePasswordPrompt } from "@/composables/usePasswordPrompt";
import { connectedDAppsDbService } from "@/database/connectedDAppsDbService";
import RequestHeader from "@/extension/connector/components/RequestHeader.vue";
import { AsyncRequest } from "@/extension/connector/rpc/asyncRequestQueue";
import { error, InternalRequest, success } from "@/extension/connector/rpc/protocol";
import { queue } from "@/extension/connector/rpc/uiRpcHandlers";
import { APIErrorCode, SignErrorCode } from "@/types/connector";
import type { AuthArgs } from "@/types/d.ts/webext-rpc";

const app = useAppStore();
const wallet = useWalletStore();
const { t } = useI18n();

const request = ref<AsyncRequest<AuthArgs>>();
const password = ref("");
const walletId = ref(0);
const prompt = usePasswordPrompt(
  () => walletId.value,
  () => wallet.name,
  password
);
const activated = useActivationDelay(request);

const isReadonly = computed(() => wallet.type === "readonly");
const isLedger = computed(() => wallet.type === "ledger");

const detachBeforeUnloadListener = useEventListener(window, "beforeunload", refuse);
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
  request.value = queue.pop(InternalRequest.Auth);
  if (!request.value) return;

  const connection = await connectedDAppsDbService.getByOrigin(request.value.origin);
  if (!connection || !connection.walletId) {
    request.value.resolve(error(APIErrorCode.Refused, "Unauthorized."));
    window.close();
    return;
  }

  walletId.value = connection.walletId;
});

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

async function authenticate() {
  if (isReadonly.value || isLedger.value || !request.value) return;
  if (!(await r$.$validate()).valid) return;

  try {
    const messageData = { message: request.value.data.message, origin: request.value.origin };
    const result = await signAuthMessage(
      messageData,
      [request.value.data.address],
      walletId.value,
      prompt.passwordOrSession(password.value)
    );

    if (!request.value) return proverError(t("wallet.emptyProof"));
    request.value.resolve(success(result));

    detachBeforeUnloadListener();
    window.close();
  } catch (e) {
    if (!(await prompt.handleError(e, r$.password))) {
      request.value.resolve(proverError(typeof e === "string" ? e : (e as Error).message));
    }
  }
}

function proverError(message: string) {
  return error(SignErrorCode.ProofGeneration, message);
}

function cancel() {
  refuse();
  detachBeforeUnloadListener();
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
      i18n-keypath="connector.auth.header"
      :favicon="request?.favicon"
      :origin="request?.origin"
    />

    <div class="flex min-h-0 grow flex-col justify-center overflow-y-auto px-4 py-1">
      <Card>
        <CardHeader>
          <CardTitle>{{ t("connector.auth.selectedAddress") }}</CardTitle>
        </CardHeader>

        <CardContent><AddressText :address="request?.data.address" /></CardContent>
      </Card>
    </div>

    <ActionFooter>
      <Alert v-if="isReadonly || isLedger" variant="destructive">
        <AlertCircleIcon class="size-5" />
        <AlertTitle v-if="isReadonly">{{ t("wallet.readonlyWallet") }}</AlertTitle>
        <AlertTitle v-else-if="isLedger">{{ t("wallet.ledgerWallet") }}</AlertTitle>
        <AlertDescription>{{ t("wallet.cantSignData") }}</AlertDescription>
      </Alert>

      <Form v-else-if="!prompt.unlocked" @submit="authenticate">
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
          @click="authenticate"
          >{{ t("common.authenticate") }}</Button
        >
      </div>
    </ActionFooter>
  </div>
</template>
