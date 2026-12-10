import { EyeOffIcon, ShieldAlertIcon } from "@lucide/vue";
import { cva, type VariantProps } from "class-variance-authority";

export const assetSignIconVariants = cva(
  "border-accent bg-accent size-5 min-w-5 rounded-full border p-0.5",
  {
    variants: {
      variant: {
        positive: "text-success",
        negative: "text-destructive",
        equal: "text-muted-foreground",
        swap: "",
        burn: "border-none bg-transparent"
      }
    },
    defaultVariants: {
      variant: "equal"
    }
  }
);

export type AssetSignIconVariants = VariantProps<typeof assetSignIconVariants>;

export const TOKEN_FLAG_ICONS = { scam: ShieldAlertIcon, nsfw: EyeOffIcon };
export { default as AssetSignIcon } from "./AssetSignIcon.vue";
export { default as AssetIcon } from "./AssetIcon.vue";
export { default as AssetIconStack } from "./AssetIconStack.vue";
export { default as AssetInput } from "./AssetInput.vue";
export { default as AssetSelect } from "./AssetSelect.vue";
export { default as AssetInputSelect, type SelectableAsset } from "./AssetInputSelect.vue";
export { default as AssetSwapPair } from "./AssetSwapPair.vue";
export { default as AssetInfoDialog } from "./AssetInfoDialog.vue";
export { default as AssetImageSandbox } from "./AssetImageSandbox.vue";
export { default as SwapIcon } from "./SwapIcon.vue";
export { default as TokenFlagBadge } from "./TokenFlagBadge.vue";
