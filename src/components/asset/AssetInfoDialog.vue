<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  BracesIcon,
  DecimalsArrowRightIcon,
  HandCoinsIcon,
  KeyRoundIcon,
  MilestoneIcon
} from "@lucide/vue";
import { useI18n } from "vue-i18n";
import { AssetIcon, AssetImageSandbox } from "@/components/asset";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import { Separator } from "@/components/ui/separator";
import { StatsCard } from "@/components/ui/stats-card";
import { bn, decimalize } from "@/common/bigNumber";
import { cn } from "@/common/utils";
import { useFormat } from "@/composables/useFormat";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { assetInfoDbService } from "@/database/assetInfoDbService";
import { IAssetInfo } from "@/types/database";
import { AssetSubtype } from "@/types/internal";

interface Props {
  tokenId: string;
  /** Asset info to display instead of the stored one, e.g. for tokens not minted yet. */
  preview?: IAssetInfo;
  /** Whether the token is being minted by the transaction under review. */
  minting?: boolean;
}

type JsonDescription = {
  title?: string;
  meta?: Map<string, string>;
};

const format = useFormat();
const { t } = useI18n();

const props = withDefaults(defineProps<Props>(), { preview: undefined, minting: false });
const emit = defineEmits(["close"]);

const opened = ref(true);
const asset = ref(Object.freeze({} as IAssetInfo | undefined));

const emissionAmount = computed(() => {
  if (!asset.value?.emissionAmount) return "";

  let amount = bn(asset.value.emissionAmount);
  if (asset.value.decimals) {
    amount = decimalize(amount, asset.value.decimals);
  }

  return format.number.decimal(amount ?? bn(0), undefined, Number.MAX_SAFE_INTEGER);
});

const isImageNft = computed(() => {
  return asset.value?.subtype === AssetSubtype.PictureArtwork;
});

const contentUrl = computed(() => {
  if (!asset.value?.artworkUrl && !asset.value?.artworkCover) return;
  return asset.value.artworkUrl ?? asset.value.artworkCover;
});

const description = computed((): JsonDescription => {
  if (!asset.value?.description) return {};

  if (
    (asset.value.description.startsWith("{") && asset.value.description.endsWith("}")) ||
    (asset.value.description.startsWith("[") && asset.value.description.endsWith("]"))
  ) {
    try {
      const parsed = JSON.parse(asset.value.description);
      const obj: JsonDescription = {};
      const map = new Map<string, string>();
      let count = 0;

      for (const key in parsed) {
        const type = typeof parsed[key];
        if (key.startsWith("_")) continue;
        if (!obj.title && (key.toLowerCase() === "title" || key.toLowerCase() === "description")) {
          obj.title = parsed[key];
          continue;
        }

        // avoid too many data points
        if (count <= 6) {
          count++;
        } else {
          break;
        }

        switch (type) {
          case "bigint":
          case "boolean":
          case "number":
            map.set(expandCamelCase(key), String(parsed[key]));
            break;
          case "object":
            map.set(expandCamelCase(key), JSON.stringify(parsed[key], null, 2));
            break;
          case "string":
            map.set(expandCamelCase(key), parsed[key]);
            break;
          default:
            break;
        }
      }

      if (map.size) obj.meta = map;
      return obj;
    } catch {
      return { title: asset.value.description };
    }
  }

  return { title: asset.value.description };
});

function expandCamelCase(str: string): string {
  // Split the string at each uppercase letter and join with a space
  return str
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, function (match) {
      return match.toUpperCase();
    })
    .trim();
}

watch(() => [props.tokenId, props.preview], getAssetInfo, { immediate: true });

async function getAssetInfo() {
  if (props.preview) {
    asset.value = Object.freeze(props.preview);
    return;
  }

  if (!props.tokenId || props.tokenId === ERG_TOKEN_ID) return;
  asset.value = Object.freeze(await assetInfoDbService.get(props.tokenId));
}

function handleOpenUpdates(open: boolean) {
  if (!open) emit("close");
}

function openDialog() {
  opened.value = true;
}

function closeDialog(): void {
  opened.value = false;
}

defineExpose({ open: openDialog, close: closeDialog });
</script>

<template>
  <Drawer v-model:open="opened" @update:open="handleOpenUpdates">
    <DrawerContent>
      <DrawerHeader>
        <AssetIcon
          v-if="!isImageNft"
          class="pointer-events-none mx-auto size-20 pb-1"
          :token-id="asset?.id ?? tokenId"
          :type="asset?.subtype"
        />

        <DrawerTitle>
          <div class="xs:m-auto w-fit max-w-70 truncate leading-tight">
            {{ asset?.name ? format.asset.redactHosts(asset.name) : asset?.id }}
          </div>
        </DrawerTitle>
        <DrawerDescription class="max-w-90">
          <ScrollArea v-if="description.title" type="hover">
            <div class="max-h-16" :class="{ 'break-all': !description.title?.includes(' ') }">
              {{ description.title }}
            </div>
          </ScrollArea>
        </DrawerDescription>
      </DrawerHeader>

      <ScrollArea type="hover" class="-mx-6 grow" edge-shadows>
        <div :class="cn('flex flex-col gap-4 px-6', isImageNft ? 'max-h-[50vh]' : 'max-h-[45vh]')">
          <div v-if="isImageNft && contentUrl" class="relative">
            <AssetImageSandbox
              display-external-link
              :src="contentUrl"
              object-fit="cover"
              class="border-input min-h-[240px] w-full rounded-md border"
            />
          </div>

          <Alert v-if="props.minting" class="border-success/40 [&>svg]:text-success">
            <MilestoneIcon />
            <AlertTitle>{{ t("transaction.sign.newToken") }}</AlertTitle>
            <AlertDescription>{{ t("transaction.sign.newTokenDesc") }}</AlertDescription>
          </Alert>

          <div class="grid grid-cols-2 gap-4">
            <StatsCard
              class="col-span-2"
              :title="t('asset.info.emissionAmount')"
              :content="emissionAmount"
              :icon="HandCoinsIcon"
            />
            <StatsCard
              :title="t('common.tokenId')"
              :content="asset?.id ?? ''"
              :icon="KeyRoundIcon"
            />
            <StatsCard
              v-if="asset?.mintingTransactionId || !props.minting"
              :title="t('asset.info.mintTxId')"
              :content="asset?.mintingTransactionId ?? ''"
              :icon="MilestoneIcon"
            />
            <StatsCard
              v-else
              :title="t('asset.info.decimals')"
              :content="String(asset?.decimals ?? 0)"
              :display-copy-button="false"
              :icon="DecimalsArrowRightIcon"
            />
          </div>

          <template v-if="description.meta && description.meta.size">
            <Separator :label="t('asset.info.additionalMetadata')" class="my-2" />

            <div class="grid grid-cols-1 gap-4">
              <StatsCard
                v-for="kv in description.meta"
                :key="kv[0]"
                :title="kv[0]"
                :content="kv[1]"
                :icon="BracesIcon"
              />
            </div>
          </template>
        </div>
      </ScrollArea>

      <DrawerFooter v-once>
        <DrawerClose as-child>
          <Button variant="outline" type="submit">{{ t("common.close") }}</Button>
        </DrawerClose>
      </DrawerFooter>
    </DrawerContent>
  </Drawer>
</template>
