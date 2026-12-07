import { Component } from "vue";
import { CombineIcon, ShapesIcon } from "@lucide/vue";
import { PickupKeys } from "vue-i18n";
import { ComponentProps } from "@/composables/useProgrammaticDialog";
import { MessageSchema } from "@/i18n";

type IconComponent<T extends Component> = {
  component: T;
  props?: ComponentProps<T, Record<string, unknown>>;
};

export type DAppManifestItem<T extends Component = Component> = {
  titleKeyPath: PickupKeys<MessageSchema, "dapps">;
  summaryKeyPath: PickupKeys<MessageSchema, "dapps">;
  icon: IconComponent<T>;
  path: string;
};

function component<T extends Component>(
  component: T,
  props?: ComponentProps<T, Record<string, unknown>>
): IconComponent<T> {
  return { component, props };
}

export const dappsManifest: DAppManifestItem[] = [
  {
    titleKeyPath: "walletOptimizer.title",
    summaryKeyPath: "walletOptimizer.summary",
    icon: component(CombineIcon, { strokeWidth: 1.5 }),
    path: "/dapps/wallet-optimization"
  },
  {
    titleKeyPath: "nativeTokens.title",
    summaryKeyPath: "nativeTokens.summary",
    icon: component(ShapesIcon, { strokeWidth: 1.5 }),
    path: "/dapps/native-tokens"
  }
];
