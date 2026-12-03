import type { BigNumber } from "@/common/bigNumber";
import { useAppStore } from "@/stores/appStore";
import { useAssetsStore } from "@/stores/assetsStore";
import { rankAssets, type StateAddress } from "@/stores/walletStore";
import { bn } from "@/common/bigNumber";
import { isErg } from "@/common/utils";
import type { AssetInfo } from "@/types/internal";
import { useFormat } from "./useFormat";

export interface AddressAsset extends AssetInfo {
  balance: BigNumber;
  /** In ERG, zero for tokens without a rate. */
  value: BigNumber;
}

export function useAddressAssets() {
  const app = useAppStore();
  const assetsStore = useAssetsStore();
  const format = useFormat();

  function assetsOf(address: StateAddress): AddressAsset[] {
    return address.assets
      .filter((a) => !assetsStore.blacklist.includes(a.tokenId))
      .map(({ tokenId, metadata, confirmedAmount, unconfirmedAmount }) => {
        const balance = confirmedAmount.plus(unconfirmedAmount ?? 0);
        return { tokenId, metadata, balance, value: balance.times(assetsStore.ergRate(tokenId)) };
      })
      .filter((a) => a.balance.gt(0))
      .sort(rankAssets((a) => a.value));
  }

  function totalOf(assets: AddressAsset[]): BigNumber {
    return assets.reduce((acc, a) => acc.plus(a.value), bn(0));
  }

  function hasValue({ tokenId, value }: { tokenId: string; value: BigNumber }): boolean {
    if (!assetsStore.pricesLoaded || value.isZero()) return false;
    // without a fiat rate, ERG's value is its own amount
    return assetsStore.ergPrice > 0 || !isErg(tokenId);
  }

  /** Formats an ERG value in the conversion currency, or in ERG while it has no rate. */
  function formatValue(value: BigNumber): string {
    return assetsStore.ergPrice > 0
      ? format.number.currency(
          value.times(assetsStore.ergPrice),
          app.settings.conversionCurrency,
          2
        )
      : format.number.currency(value, "erg", 2);
  }

  return { assetsOf, totalOf, hasValue, formatValue };
}
