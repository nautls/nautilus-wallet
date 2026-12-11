<script setup lang="ts">
import { computed, HTMLAttributes } from "vue";
import { Avatar, Style } from "@dicebear/core/lite";
import waves from "@dicebear/styles/waves.json";
import { blake2b, hex, utf8 } from "@fleet-sdk/crypto";
import { useI18n } from "vue-i18n";
import { cn } from "@/common/utils";
import { IDbWallet } from "@/types/database";
import { WalletType } from "@/types/internal";

const wavesStyle = new Style(waves);
const AVATAR_PERSONALIZATION = utf8.decode("nautilus.avatars");
const AVATAR_HASH_PARAMS = { dkLen: 32, personalization: AVATAR_PERSONALIZATION };
const AVATAR_BACKGROUNDS = [
  "#0369a1",
  "#047857",
  "#0f766e",
  "#1d4ed8",
  "#1e293b",
  "#4338ca",
  "#6d28d9",
  "#a21caf",
  "#b45309",
  "#c2410c",
  "#4d7c0f",
  "#a16207"
];

const props = defineProps<{
  wallet: IDbWallet;
  concise?: boolean;
  class?: HTMLAttributes["class"];
}>();

const { t } = useI18n();

const avatar = computed(() => {
  const seed = hex.encode(blake2b(hex.decode(props.wallet.publicKey), AVATAR_HASH_PARAMS));
  return new Avatar(wavesStyle, { seed, backgroundColor: AVATAR_BACKGROUNDS }).toDataUri();
});

function walletTypeToString(type: WalletType): string {
  switch (type) {
    case "standard":
      return t("wallet.type.standard");
    case "readonly":
      return t("wallet.type.readonly");
    case "ledger":
      return t("wallet.type.ledger");
    default:
      return "";
  }
}
</script>

<template>
  <div :class="cn('flex h-auto w-full flex-row items-center gap-2 rounded text-left', props.class)">
    <span class="relative inline-flex shrink-0">
      <img
        :src="avatar"
        alt=""
        data-wallet-avatar
        width="28"
        height="28"
        class="ml-px inline-block size-7 rounded-md"
      />
      <slot name="badge" />
    </span>

    <div class="flex w-full flex-col justify-between whitespace-nowrap">
      <div
        class="w-full max-w-[110px] truncate text-sm leading-tight"
        :class="concise ? 'max-w-[125px] font-normal' : 'font-semibold'"
      >
        {{ wallet.name }}
      </div>

      <div class="text-muted-foreground max-w-27.5 truncate text-xs leading-tight">
        <slot name="subtitle">{{ walletTypeToString(wallet.type) }}</slot>
      </div>
    </div>
  </div>
</template>
