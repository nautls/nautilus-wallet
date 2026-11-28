import {
  AddressState,
  AddressType,
  AssetStandard,
  AssetSubtype,
  AssetType,
  Network,
  WalletSettings,
  WalletType
} from "@/types/internal";

export type NotNullId<T extends { id?: number }> = T & { id: number };

export type Chain = "ergo";

export interface IDbWallet {
  id?: number;
  name: string;
  chain: { id: Chain; network: Network };
  type: WalletType;
  publicKey: string;
  chainCode: string;
  settings: WalletSettings;
  needsBackup: boolean;
  createdAt: number;
}

/**
 * Wallet record as stored in the IndexedDB `wallets` table, before wallets were moved
 * to `browser.storage.local`. `mnemonic` is a CryptoJS `AES.encrypt` ciphertext.
 */
export interface ILegacyDbWallet extends Omit<
  IDbWallet,
  "chain" | "type" | "needsBackup" | "createdAt"
> {
  network: number;
  type: number;
  mnemonic?: string;
  lastSynced?: number;
}

/**
 * When a wallet's cached addresses and assets were last synced. Kept in IndexedDB along
 * with them, so that clearing it forces a new sync.
 */
export interface IDbWalletSync {
  walletId: number;
  lastSynced: number;
}

/** What the wallet's spendable boxes last looked like, for its fragmentation and demurrage alerts. */
export interface IDbWalletHealth {
  walletId: number;
  boxCount: number;
  oldestBoxHeight?: number;
  /** The relay refused to follow an address's boxes for having too many. */
  tooManyBoxes: boolean;
  /** When all the boxes were last read. */
  checkedAt: number;
}

export interface IDbAddress {
  type: AddressType;
  state: AddressState;
  script: string;
  index: number;
  walletId: number;
}

export interface IDbAsset {
  tokenId: string;
  confirmedAmount: string;
  unconfirmedAmount?: string;
  address: string;
  walletId: number;
}

export interface IDbDAppConnection {
  origin: string;
  walletId: number;
  favicon?: string;
}

export interface IAssetInfo {
  id: string;
  mintingBoxId: string;
  mintingTransactionId?: string;
  name?: string;
  decimals?: number;
  standard?: AssetStandard;
  type: AssetType;
  subtype?: AssetSubtype;
  emissionAmount?: string;
  description?: string;
  artworkUrl?: string;
  artworkCover?: string;
  artworkHash?: string;
}
