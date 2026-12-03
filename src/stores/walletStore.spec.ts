import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bn } from "@/common/bigNumber";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { assetIconMap } from "@/mappers/assetIconMap";
import { IDbAddress, IDbAsset, IDbWallet, NotNullId } from "@/types/database";
import { AddressState, AddressType } from "@/types/internal";
import { incomingAmount, rankAssets, useWalletStore } from "./walletStore";

const mocks = vi.hoisted(() => ({
  appStore: {
    loading: false,
    wallets: [] as NotNullId<IDbWallet>[],
    settings: { lastOpenedWalletId: 0 },
    updateWallet: vi.fn(async () => {})
  },
  loadMetadata: vi.fn(async () => {}),
  ergRate: vi.fn<(tokenId: string) => number>(() => 0),
  getAssetsByWalletId: vi.fn(),
  getAddressesByWalletId: vi.fn(),
  getLastSynced: vi.fn(),
  getHealthByWalletId: vi.fn()
}));

vi.mock("webextension-polyfill", () => ({ default: {} }));

vi.mock("vue-router", () => ({
  useRouter: () => ({ push: vi.fn() })
}));

vi.mock("./appStore", () => ({
  useAppStore: () => mocks.appStore
}));

vi.mock("./assetsStore", () => ({
  useAssetsStore: () => ({
    metadata: new Map(),
    blacklist: [],
    ergRate: mocks.ergRate,
    loadMetadata: mocks.loadMetadata
  })
}));

vi.mock("./chainStore", () => ({
  useChainStore: () => ({ height: 1_000_000 })
}));

vi.mock("./relayStore", () => ({
  useRelayStore: () => ({ relay: undefined })
}));

vi.mock("@/chains/ergo/hdKey", () => ({
  default: {
    fromPublicKey: vi.fn(() => ({
      deriveAddresses: vi.fn(() => []),
      deriveAddress: vi.fn()
    }))
  }
}));

vi.mock("@/chains/ergo/services/hergmesService", () => ({
  getAddressBalances: vi.fn(async () => []),
  getBoxSummary: vi.fn(async () => ({ count: 0 }))
}));

vi.mock("@/database/addressesDbService", () => ({
  addressesDbService: {
    getByWalletId: mocks.getAddressesByWalletId,
    put: vi.fn(async () => "")
  }
}));

vi.mock("@/database/assetsDbService", () => ({
  assetsDbService: {
    getByWalletId: mocks.getAssetsByWalletId
  }
}));

vi.mock("@/database/walletHealthDbService", () => ({
  walletHealthDbService: {
    getByWalletId: mocks.getHealthByWalletId,
    put: vi.fn(async () => {})
  }
}));

vi.mock("@/database/walletSyncDbService", () => ({
  walletSyncDbService: {
    getLastSynced: mocks.getLastSynced,
    save: vi.fn(async () => {}),
    clear: vi.fn(async () => {})
  }
}));

function makeWallet(id: number): NotNullId<IDbWallet> {
  return {
    id,
    name: `Wallet ${id}`,
    chain: { id: "ergo", network: "mainnet" },
    type: "standard",
    publicKey: `02${id.toString(16).padStart(64, "0")}`,
    chainCode: id.toString(16).padStart(64, "0"),
    settings: { avoidAddressReuse: false, addressFilter: "all", defaultChangeIndex: 0 },
    needsBackup: false,
    createdAt: 1_700_000_000_000
  };
}

function makeAddress(walletId: number, script: string): IDbAddress {
  return {
    type: AddressType.P2PK,
    state: AddressState.Used,
    script,
    index: 0,
    walletId
  };
}

function makeAsset(walletId: number, address: string, tokenId: string): IDbAsset {
  return {
    walletId,
    address,
    tokenId,
    confirmedAmount: "1000"
  };
}

describe("incomingAmount", () => {
  it("is undefined when nothing is pending", () => {
    expect(incomingAmount([{}, { unconfirmedAmount: undefined }])).toBeUndefined();
  });

  it("is the pending amount received from someone else", () => {
    expect(incomingAmount([{ unconfirmedAmount: bn(5) }, {}])?.toString()).toBe("5");
  });

  it("nets a spend's change against its spent inputs", () => {
    const spend = [{ unconfirmedAmount: bn(-100) }, { unconfirmedAmount: bn(89.9) }];
    expect(incomingAmount(spend)).toBeUndefined();
  });

  it("keeps what is left over after a spend", () => {
    const assets = [{ unconfirmedAmount: bn(-10) }, { unconfirmedAmount: bn(25) }];
    expect(incomingAmount(assets)?.toString()).toBe("15");
  });
});

describe("rankAssets", () => {
  const [KNOWN_A, KNOWN_B] = assetIconMap.keys().filter((id) => id !== ERG_TOKEN_ID);

  const asset = (tokenId: string, value = 0, name?: string) => ({
    tokenId,
    value: bn(value),
    metadata: name ? { name } : undefined
  });

  function ranked(...assets: ReturnType<typeof asset>[]) {
    const ids = (list: typeof assets) =>
      list.sort(rankAssets((x) => x.value)).map((x) => x.tokenId);
    const result = ids([...assets]);
    expect(ids([...assets].reverse())).toEqual(result);

    return result;
  }

  it("puts ERG first, then known assets, whatever the others are worth", () => {
    expect(ranked(asset("x", 1_000), asset(KNOWN_A), asset(ERG_TOKEN_ID))).toEqual([
      ERG_TOKEN_ID,
      KNOWN_A,
      "x"
    ]);
  });

  it("sorts each group by value, highest first", () => {
    expect(
      ranked(
        asset("x", 0, "A"),
        asset("y", 2, "B"),
        asset("z", 10, "C"),
        asset(KNOWN_A, 1, "A"),
        asset(KNOWN_B, 5, "B")
      )
    ).toEqual([KNOWN_B, KNOWN_A, "z", "y", "x"]);
  });

  it("sorts assets of the same value by name, or token ID without one", () => {
    expect(ranked(asset("x", 1, "Beta"), asset("y", 1, "Alpha"), asset("azure", 1))).toEqual([
      "y",
      "azure",
      "x"
    ]);
  });

  it("sorts assets of the same value and name by token ID", () => {
    expect(ranked(asset("b", 1, "Same"), asset("a", 1, "Same"))).toEqual(["a", "b"]);
  });
});

describe("walletStore.balance", () => {
  it("is ranked by the value of the whole holding", async () => {
    setActivePinia(createPinia());
    mocks.appStore.wallets = [makeWallet(1)];
    mocks.getAddressesByWalletId.mockResolvedValue([makeAddress(1, "addr")]);
    mocks.getAssetsByWalletId.mockResolvedValue([
      { ...makeAsset(1, "addr", "pricey"), confirmedAmount: "1" },
      { ...makeAsset(1, "addr", "plenty"), confirmedAmount: "100" },
      makeAsset(1, "addr", "unpriced")
    ]);
    mocks.getLastSynced.mockResolvedValue(undefined);
    mocks.getHealthByWalletId.mockResolvedValue(undefined);
    const rates: Record<string, number> = { pricey: 10, plenty: 1 };
    mocks.ergRate.mockImplementation((tokenId) => rates[tokenId] ?? 0);

    const wallet = useWalletStore();
    await wallet.load(1, { syncInBackground: true });

    expect(wallet.balance.map((x) => x.tokenId)).toEqual(["plenty", "pricey", "unpriced"]);
  });
});

describe("walletStore.load", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.appStore.wallets = [makeWallet(1), makeWallet(2)];
    mocks.appStore.settings.lastOpenedWalletId = 0;
    mocks.loadMetadata.mockReset().mockResolvedValue(undefined);
    mocks.getAssetsByWalletId.mockReset();
    mocks.getAddressesByWalletId.mockReset();
    mocks.getLastSynced.mockReset().mockImplementation(async () => Date.now());
    mocks.getHealthByWalletId.mockReset().mockResolvedValue(undefined);
  });

  it("ignores a superseded load when another wallet load starts concurrently", async () => {
    const wallet1Address = makeAddress(1, "addr-wallet-1");
    const wallet2Address = makeAddress(2, "addr-wallet-2");

    let resolveWallet1Assets!: (assets: IDbAsset[]) => void;
    let resolveWallet2Assets!: (assets: IDbAsset[]) => void;
    const wallet1AssetsPromise = new Promise<IDbAsset[]>((resolve) => {
      resolveWallet1Assets = resolve;
    });
    const wallet2AssetsPromise = new Promise<IDbAsset[]>((resolve) => {
      resolveWallet2Assets = resolve;
    });

    mocks.getAssetsByWalletId.mockImplementation((id: number) =>
      id === 1 ? wallet1AssetsPromise : wallet2AssetsPromise
    );
    mocks.getAddressesByWalletId.mockImplementation((id: number) =>
      Promise.resolve(id === 1 ? [wallet1Address] : [wallet2Address])
    );

    const store = useWalletStore();
    const firstLoad = store.load(1);
    const secondLoad = store.load(2);

    resolveWallet1Assets([]);
    await firstLoad;

    expect(store.loading).toBe(true);
    expect(store.id).toBe(2);
    expect(store.addresses).toEqual([]);
    expect(mocks.appStore.settings.lastOpenedWalletId).toBe(0);

    resolveWallet2Assets([]);
    await secondLoad;

    expect(store.loading).toBe(false);
    expect(store.id).toBe(2);
    expect(store.addresses.map((a) => a.script)).toEqual(["addr-wallet-2"]);
    expect(mocks.appStore.settings.lastOpenedWalletId).toBe(2);
  });

  it("discards a late address lookup from a superseded load", async () => {
    const wallet1Address = makeAddress(1, "addr-wallet-1");
    const wallet2Address = makeAddress(2, "addr-wallet-2");
    const wallet1Asset = makeAsset(1, "addr-wallet-1", "token-1");
    const wallet2Asset = makeAsset(2, "addr-wallet-2", "token-2");

    let resolveWallet1Addresses!: (addresses: IDbAddress[]) => void;
    const wallet1AddressesPromise = new Promise<IDbAddress[]>((resolve) => {
      resolveWallet1Addresses = resolve;
    });

    mocks.getAssetsByWalletId.mockImplementation((id: number) =>
      Promise.resolve(id === 1 ? [wallet1Asset] : [wallet2Asset])
    );
    mocks.getAddressesByWalletId.mockImplementation((id: number) =>
      id === 1 ? wallet1AddressesPromise : Promise.resolve([wallet2Address])
    );

    const store = useWalletStore();
    const firstLoad = store.load(1);
    // let firstLoad advance past assets and metadata reads to getAddressesByWalletId
    await Promise.resolve();
    await Promise.resolve();

    await store.load(2);
    expect(store.loading).toBe(false);
    expect(store.id).toBe(2);
    expect(store.addresses.map((a) => a.script)).toEqual(["addr-wallet-2"]);

    resolveWallet1Addresses([wallet1Address]);
    await firstLoad;

    expect(store.loading).toBe(false);
    expect(store.id).toBe(2);
    expect(store.addresses.map((a) => a.script)).toEqual(["addr-wallet-2"]);
    expect(mocks.appStore.settings.lastOpenedWalletId).toBe(2);
  });
});
