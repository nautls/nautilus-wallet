import { dbContext } from "@/database/dbContext";
import { IDbWalletHealth } from "@/types/database";

class WalletHealthDbService {
  public async getByWalletId(walletId: number): Promise<IDbWalletHealth | undefined> {
    return dbContext.walletHealth.get(walletId);
  }

  public async put(health: IDbWalletHealth): Promise<void> {
    await dbContext.walletHealth.put(health);
  }
}

export const walletHealthDbService = new WalletHealthDbService();
