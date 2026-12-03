<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import { PlusIcon, RefreshCwIcon, TrashIcon } from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { NameService } from "@/chains/ergo/services/nameService";
import { cn } from "@/common/utils";
import { useNameServices } from "@/composables/useNameServices";
import { useProgrammaticDialog } from "@/composables/useProgrammaticDialog";
import NameServiceDetails from "./NameServiceDetails.vue";
import NameServiceDialog from "./NameServiceDialog.vue";

const { t } = useI18n();
const { services, disable, checkUpdate } = useNameServices();
const { open: openDialog } = useProgrammaticDialog(NameServiceDialog);

const checking = ref<string>();
let unmounted = false;
onUnmounted(() => (unmounted = true));

async function update(service: NameService) {
  checking.value = service.origin;
  try {
    const changed = await checkUpdate(service);
    if (changed && !unmounted) openDialog({ update: changed });
  } finally {
    checking.value = undefined;
  }
}
</script>

<template>
  <Card data-name-service-settings>
    <CardHeader>
      <CardTitle>{{ t("nameService.title") }}</CardTitle>
      <CardDescription>{{ t("nameService.desc") }}</CardDescription>
    </CardHeader>

    <CardContent class="flex flex-col gap-4">
      <div
        v-for="service in services"
        :key="service.origin"
        :data-name-service="service.origin"
        class="flex items-start gap-1"
      >
        <NameServiceDetails :service="service" />
        <Button
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground hover:text-foreground -mt-1 ml-auto"
          data-update-name-service
          :disabled="!!checking"
          :aria-label="t('nameService.checkUpdate', { service: service.name })"
          :title="t('nameService.checkUpdate', { service: service.name })"
          @click="update(service)"
        >
          <RefreshCwIcon :class="cn(checking === service.origin && 'animate-spin')" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          class="text-muted-foreground hover:text-foreground -mt-1 -mr-1"
          data-disable-name-service
          :aria-label="t('nameService.disable', { service: service.name })"
          :title="t('nameService.disable', { service: service.name })"
          @click="disable(service.origin)"
        >
          <TrashIcon />
        </Button>
      </div>

      <Button
        id="add-name-service"
        :disabled="!!checking"
        variant="outline"
        class="w-full"
        @click="openDialog({ update: undefined })"
      >
        <PlusIcon />
        {{ t("nameService.add") }}
      </Button>
    </CardContent>
  </Card>
</template>
