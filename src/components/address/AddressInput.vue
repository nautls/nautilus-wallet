<script setup lang="ts">
import { computed, ref, shallowRef, useId } from "vue";
import { Maybe } from "@regle/core";
import { required, withMessage, withParams } from "@regle/rules";
import { Loader2Icon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { FormField } from "@/components/ui/form";
import { LabeledInput } from "@/components/ui/input";
import { validateAddress } from "@/chains/ergo/addresses";
import {
  NameResolution,
  ResolutionError,
  ResolutionErrorCode
} from "@/chains/ergo/services/nameService";
import { log } from "@/common/logger";
import { useNameServices } from "@/composables/useNameServices";
import { useChildRegle } from "@/composables/useValidationScope";
import EnteredNameNotice from "./EnteredNameNotice.vue";
import FittedAddress from "./FittedAddress.vue";
import NameServiceTrigger from "./NameServiceTrigger.vue";

const props = defineProps<{ id: string; label: string; readonly?: boolean }>();

/** The text entered: an address, or a name that `resolution` holds the address of. */
const input = defineModel<string>({ required: true });
const resolution = defineModel<NameResolution>("resolution");

const { t } = useI18n();
const names = useNameServices();
const footerId = useId();

const resolutionError = ref<string>();
const pending = shallowRef<{ name: string; done: Promise<void> }>();
let lastRequest = 0;

const { r$ } = useChildRegle(
  { input },
  {
    input: {
      required: withMessage(required, () => t("transaction.send.emptyAddressError")),
      validErgoAddress: withMessage(
        (value: Maybe<string>) => !value || names.isName(value.trim()) || validateAddress(value),
        () => t("validation.invalidAddress")
      ),
      resolved: withMessage(
        withParams((_, error) => !error, [resolutionError]),
        () => resolutionError.value ?? ""
      )
    }
  },
  { autoDirty: false }
);

/** Whether the name now in the field is resolving, rather than one it held before an edit. */
const isResolving = computed(() => pending.value?.name === input.value.trim());

function clearResolution() {
  resolution.value = undefined;
  resolutionError.value = undefined;
}

/** Resolves the name in the field, if it holds one that wasn't resolved since it was entered. */
async function resolve(): Promise<void> {
  if (resolution.value) {
    if (names.isEnabled(resolution.value.service.origin)) return;
    clearResolution(); // its service was disabled since, from another page
  }

  const name = input.value.trim();
  if (!names.isName(name)) return;

  if (pending.value?.name !== name) {
    pending.value = { name, done: requestResolution(name, ++lastRequest) };
  }
  await pending.value.done;
}

async function requestResolution(name: string, request: number) {
  let resolved: NameResolution | undefined;
  let error: string | undefined;
  try {
    resolved = await names.resolve(name);
  } catch (e) {
    log.error(e);
    error =
      e instanceof ResolutionError
        ? resolutionErrorText(e.code, e.service)
        : resolutionErrorText("failed");
  }

  if (request !== lastRequest) return;
  pending.value = undefined;

  // edited while it was resolving
  if (input.value.trim() !== name) return;
  resolution.value = resolved;
  resolutionError.value = error;
}

function resolutionErrorText(code: ResolutionErrorCode, service = ""): string {
  switch (code) {
    case "ambiguous":
      return t("nameService.errors.ambiguous");
    case "invalid_name":
      return t("nameService.errors.invalidName");
    case "not_registered":
      return t("nameService.errors.notRegistered");
    case "unresolvable":
      return t("nameService.errors.unresolvable", { service });
    case "expired":
      return t("nameService.errors.expired");
    case "rate_limited":
      return t("nameService.errors.rateLimited", { service });
    case "unavailable":
      return t("nameService.errors.unavailable", { service });
    case "disabled":
      return t("nameService.errors.disabled", { service });
    default:
      return t("nameService.errors.failed", { service });
  }
}

async function commit() {
  r$.input.$touch();
  await resolve();
}

/** Enter resolves a name first, so its address is seen before the form is submitted. */
function onEnter(event: KeyboardEvent) {
  if (resolution.value || !names.isName(input.value.trim())) return;

  event.preventDefault();
  if (!event.isComposing) commit();
}

defineExpose({ resolve });
</script>

<template>
  <FormField :validation="r$.input">
    <LabeledInput
      :id="props.id"
      v-model="input"
      :label="props.label"
      :described-by="resolution ? footerId : undefined"
      type="text"
      spellcheck="false"
      :readonly="props.readonly"
      @update:model-value="clearResolution"
      @keydown.enter="onEnter"
      @blur="commit"
    >
      <template v-if="isResolving" #end>
        <Loader2Icon
          data-resolving-name
          class="pointer-events-none size-4 shrink-0 animate-spin opacity-50"
          aria-hidden="true"
        />
      </template>
      <!-- opens only once resolved: opening on blur would move what the pointer is clicking -->
      <template v-if="resolution" #footer>
        <div
          :id="footerId"
          data-name-resolution
          class="text-muted-foreground flex flex-col gap-1 text-xs leading-4"
        >
          <div class="flex items-center gap-2">
            <FittedAddress data-resolved-address :address="resolution.address" class="grow" />
            <NameServiceTrigger :service="resolution.service" class="max-w-2/5 shrink-0" />
          </div>

          <EnteredNameNotice :resolution="resolution" />
        </div>
      </template>
    </LabeledInput>
    <span role="status" class="sr-only">{{ isResolving ? t("nameService.resolving") : "" }}</span>
  </FormField>
</template>
