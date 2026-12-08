<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { LockOpenIcon } from "@lucide/vue";
import { ComponentI18nScope, I18nT, PickupPaths, useI18n } from "vue-i18n";
import { displayOrigin, isSecureOrigin } from "@/common/origin";
import { MessageSchema } from "@/i18n";

interface Props {
  origin?: string;
  favicon?: string;
  i18nKeypath: PickupPaths<MessageSchema>;
  i18nScope?: ComponentI18nScope;
}

const props = defineProps<Props>();
const { t } = useI18n();

const faviconFailed = ref(false);
watch(
  () => props.favicon,
  () => (faviconFailed.value = false)
);

const domain = computed(() => (props.origin ? displayOrigin(props.origin) : "???"));
const secure = computed(() => !props.origin || isSecureOrigin(props.origin));
const monogram = computed(() => {
  if (!props.origin) return "?";
  const hostname = URL.canParse(props.origin) ? new URL(props.origin).hostname : props.origin;
  return (
    hostname
      .replace(/^www\./, "")
      .match(/[\p{L}\p{N}]/u)?.[0]
      ?.toUpperCase() ?? "?"
  );
});
</script>

<template>
  <div
    class="bg-background relative z-10 shrink-0 p-4 group-has-data-app-header/app:pt-1 after:pointer-events-none after:absolute after:inset-0 after:opacity-0 after:shadow-sm after:transition-opacity after:duration-200 group-data-scrolled/app:after:opacity-100 dark:after:shadow-[0_1px_0_var(--border),0_4px_12px_-2px_rgb(0_0_0/0.6)]"
    data-request-header
  >
    <I18nT
      :keypath="props.i18nKeypath"
      :scope="props.i18nScope ?? 'global'"
      tag="div"
      class="text-muted-foreground text-center text-sm leading-snug"
    >
      <template #host>
        <span class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span class="inline-flex min-w-0 items-center gap-1.5">
            <img
              v-if="favicon && !faviconFailed"
              :src="favicon"
              class="size-5 shrink-0 rounded-sm object-contain"
              alt=""
              aria-hidden="true"
              @error="faviconFailed = true"
            />
            <span
              v-else
              class="bg-muted text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-sm text-xs font-semibold"
              aria-hidden="true"
            >
              {{ monogram }}
            </span>
            <span
              data-request-origin
              class="text-foreground min-w-0 text-base leading-snug font-semibold break-all"
            >
              {{ domain }}
            </span>
          </span>
          <span
            v-if="!secure"
            data-request-insecure
            class="border-destructive/50 text-destructive inline-flex items-center gap-1 rounded-full border px-1.5 text-xs leading-4 font-medium"
          >
            <LockOpenIcon class="size-3" />
            {{ t("connector.notSecure") }}
          </span>
        </span>
      </template>
    </I18nT>
  </div>
</template>
