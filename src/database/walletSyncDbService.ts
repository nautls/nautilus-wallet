import { dbContext } from "@/database/dbContext";
import { IDbAddress, IDbAsset } from "@/types/database";
import { addressesDbService } from "./addressesDbService";
import { assetsDbService } from "./assetsDbService";

export type SyncResult = {
  changedAddresses: IDbAddress[];
  changedAssets: IDbAsset[];
  removedAssets: IDbAsset[];
};

class WalletSyncDbService {
  public async getLastSynced(walletId: number): Promise<number> {
    return (await dbContext.walletSync.get(walletId))?.lastSynced ?? 0;
  }

  /**
   * Persists a sync's changes along with its time, all or nothing, so `lastSynced` never
   * covers data that wasn't saved. Without `lastSynced`, the time is left as it is.
   */
  public async save(walletId: number, result: SyncResult, lastSynced?: number): Promise<void> {
    const { addresses, assets, walletSync } = dbContext;
    await dbContext.transaction("rw", [addresses, assets, walletSync], async () => {
      await addressesDbService.bulkPut(result.changedAddresses);
      await assetsDbService.bulkPut(result.changedAssets);
      await assetsDbService.bulkDelete(result.removedAssets);
      if (lastSynced !== undefined) await walletSync.put({ walletId, lastSynced });
    });
  }

  /**
   * Wipes the wallet's chain data, which can all be rebuilt by syncing it again. dApp
   * connections are kept, as they are user-granted permissions rather than chain data.
   */
  public async clear(walletId: number): Promise<void> {
    const { addresses, assets, walletSync, walletHealth } = dbContext;
    await dbContext.transaction("rw", [addresses, assets, walletSync, walletHealth], async () => {
      await addresses.where({ walletId }).delete();
      await assets.where({ walletId }).delete();
      await walletSync.delete(walletId);
      await walletHealth.delete(walletId);
    });
  }
}

export const walletSyncDbService = new WalletSyncDbService();
