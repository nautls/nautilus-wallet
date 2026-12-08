<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRegle } from "@regle/core";
import { required, withMessage, withParams } from "@regle/rules";
import { Loader2Icon, TriangleAlertIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle
} from "@/components/ui/drawer";
import { Form, FormField } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  fetchNameService,
  findConflict,
  ManifestError,
  ManifestErrorCode,
  NameService
} from "@/chains/ergo/services/nameService";
import { log } from "@/common/logger";
import { useNameServices } from "@/composables/useNameServices";
import { validUrl } from "@/validators";
import NameServiceDetails from "./NameServiceDetails.vue";

/** `update` is a change to an enabled service, to acknowledge instead of adding a new one. */
const props = defineProps<{ update?: NameService }>();

const { t } = useI18n();
const { services, isEnabled, enable, disableUnusable } = useNameServices();

const opened = ref(true);
const loading = ref(false);
const url = ref("");
const refusal = ref("");
const service = ref(props.update);
const current = ref(enabledVersion());
const acknowledged = ref(false);

const description = computed(() => {
  if (props.update) return t("nameService.updateDesc");
  return service.value ? t("nameService.confirmDesc") : t("nameService.addDesc");
});

const { r$ } = useRegle(
  { url },
  {
    url: {
      required: withMessage(required, () => t("nameService.requiredUrl")),
      validUrl,
      accepted: withMessage(
        withParams((_, refusal) => !refusal, [refusal]),
        () => refusal.value
      )
    }
  },
  { autoDirty: false }
);

watch(url, () => (refusal.value = ""));
watch(opened, reset);

/** The service being updated as it's enabled now, kept to compare with after the update. */
function enabledVersion(): NameService | undefined {
  return services.value.find((s) => s.origin === props.update?.origin);
}

function reset() {
  url.value = "";
  refusal.value = "";
  service.value = props.update;
  current.value = enabledVersion();
  acknowledged.value = false;
  r$.$reset();
}

function manifestErrorText(code: ManifestErrorCode): string {
  switch (code) {
    case "insecure":
      return t("nameService.insecureUrl");
    case "unreachable":
      return t("nameService.unreachable");
    case "network":
      return t("nameService.wrongNetwork");
    case "version":
      return t("nameService.unsupportedVersion");
    default:
      return t("nameService.malformed");
  }
}

function conflictText(conflict: NameService): string {
  return t("nameService.conflict", { service: conflict.name });
}

async function refuse(message: string) {
  service.value = undefined;
  refusal.value = message;
  await nextTick();
  await r$.$validate();
}

async function load() {
  if (loading.value) return;
  refusal.value = ""; // the same URL may work now
  await nextTick();
  const { valid } = await r$.$validate();
  if (!valid) return;

  const entered = url.value;
  loading.value = true;
  try {
    const found = await fetchNameService(entered);
    // closed meanwhile
    if (!opened.value || url.value !== entered) return;

    if (isEnabled(found.origin)) {
      return await refuse(t("nameService.alreadyEnabled"));
    }

    const conflict = findConflict(found, services.value);
    if (conflict) return await refuse(conflictText(conflict));

    acknowledged.value = false;
    service.value = found;
  } catch (e) {
    log.error(e);
    if (!opened.value || url.value !== entered) return;
    await refuse(manifestErrorText(e instanceof ManifestError ? e.code : "malformed"));
  } finally {
    loading.value = false;
  }
}

async function confirm() {
  if (!service.value || !acknowledged.value) return;

  // another page may have enabled a conflicting service meanwhile
  const conflict = enable(service.value);
  if (conflict && !props.update) return refuse(conflictText(conflict));
  if (conflict) disableUnusable(service.value);
  setOpened(false);
}

function setOpened(open: boolean) {
  opened.value = open;
}

defineExpose({ open: () => setOpened(true), close: () => setOpened(false) });
</script>

<template>
  <Drawer v-model:open="opened">
    <DrawerContent class="max-h-[90dvh]">
      <DrawerHeader>
        <DrawerTitle>{{ update ? t("nameService.update") : t("nameService.add") }}</DrawerTitle>
        <DrawerDescription class="hyphens-auto">
          {{ description }}
        </DrawerDescription>
      </DrawerHeader>

      <ScrollArea type="hover" class="-mx-6 min-h-0" edge-shadows>
        <div class="flex max-h-[50vh] flex-col gap-6 px-6 py-1">
          <template v-if="service">
            <div v-if="current" id="name-service-current" class="flex flex-col gap-1">
              <span class="text-muted-foreground text-xs">{{ t("nameService.current") }}</span>
              <NameServiceDetails :service="current" />
            </div>
            <div id="name-service-preview" class="flex flex-col gap-1">
              <span v-if="current" class="text-muted-foreground text-xs">{{
                t("nameService.updated")
              }}</span>
              <NameServiceDetails :service="service" />
            </div>

            <Alert id="name-service-warning" class="[&>svg]:text-warning">
              <TriangleAlertIcon />
              <AlertTitle>{{ t("nameService.warningTitle") }}</AlertTitle>
              <AlertDescription class="text-foreground">
                <ul class="list-disc space-y-1 pl-4 text-xs">
                  <li>{{ t("nameService.warningThirdParty") }}</li>
                  <li>{{ t("nameService.warningUnchecked") }}</li>
                  <li>{{ t("nameService.warningFunds") }}</li>
                  <li>{{ t("nameService.warningPrivacy") }}</li>
                </ul>
              </AlertDescription>
            </Alert>

            <div class="flex items-start gap-2">
              <Checkbox id="name-service-acknowledge" v-model="acknowledged" />
              <Label for="name-service-acknowledge" class="leading-4">
                {{ t("nameService.acknowledge") }}
              </Label>
            </div>
          </template>

          <Form v-else @submit="load">
            <FormField :validation="r$.url">
              <Label for="name-service-url">{{ t("nameService.url") }}</Label>
              <Input
                id="name-service-url"
                v-model="url"
                type="text"
                spellcheck="false"
                placeholder="https://"
                :disabled="loading"
              />
            </FormField>
          </Form>
        </div>
      </ScrollArea>

      <DrawerFooter class="flex-row gap-4">
        <DrawerClose as-child>
          <Button id="name-service-cancel" class="flex-1" variant="outline">{{
            t("common.cancel")
          }}</Button>
        </DrawerClose>
        <Button
          v-if="service"
          id="name-service-enable"
          class="flex-2"
          :disabled="!acknowledged"
          @click="confirm"
          >{{ update ? t("nameService.updateAction") : t("nameService.enable") }}</Button
        >
        <Button v-else id="name-service-continue" class="flex-2" :disabled="loading" @click="load">
          <Loader2Icon v-if="loading" class="animate-spin" />
          {{ t("nameService.continue") }}
        </Button>
      </DrawerFooter>
    </DrawerContent>
  </Drawer>
</template>
