import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InternalEvent, InternalRequest } from "../connector/rpc/protocol";

type Handler = (msg: { data?: unknown; sender: { tabId: number } }) => Promise<unknown>;
type RemovedListener = (windowId: number) => void;

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  removedListeners: new Set<(windowId: number) => void>(),
  tabRemovedListeners: new Set<(tabId: number) => void>(),
  updateTab: vi.fn(),
  sendMessage: vi.fn(),
  createWindow: vi.fn(),
  checkConnection: vi.fn(),
  getByOrigin: vi.fn(),
  getByScript: vi.fn(),
  getPlatformInfo: vi.fn(),
  setAccessLevel: vi.fn(async () => {}),
  installedListeners: new Set<(details: { reason: string }) => void>(),
  startupListeners: new Set<() => void>(),
  migrate: vi.fn(async () => {}),
  clearStaleMask: vi.fn(async () => {}),
  markFeaturesSeen: vi.fn(async () => {}),
  hasValidBoxIds: vi.fn()
}));

vi.mock("webext-bridge", () => ({ isInternalEndpoint: () => true }));

vi.mock("webext-bridge/background", () => ({
  onMessage: (id: string, handler: Handler) => mocks.handlers.set(id, handler),
  sendMessage: mocks.sendMessage
}));

vi.mock("@/common/browser", () => ({
  browser: {
    runtime: {
      getPlatformInfo: mocks.getPlatformInfo,
      onInstalled: {
        addListener: (fn: (details: { reason: string }) => void) => mocks.installedListeners.add(fn)
      },
      onStartup: { addListener: (fn: () => void) => mocks.startupListeners.add(fn) }
    },
    storage: {
      local: { setAccessLevel: mocks.setAccessLevel, onChanged: { addListener: vi.fn() } }
    },
    tabs: {
      get: async () => ({ favIconUrl: "favicon.png" }),
      update: mocks.updateTab,
      onRemoved: {
        addListener: (fn: RemovedListener) => mocks.tabRemovedListeners.add(fn),
        removeListener: (fn: RemovedListener) => mocks.tabRemovedListeners.delete(fn)
      }
    },
    windows: {
      onRemoved: {
        addListener: (fn: RemovedListener) => mocks.removedListeners.add(fn),
        removeListener: (fn: RemovedListener) => mocks.removedListeners.delete(fn)
      }
    }
  }
}));

vi.mock("@/common/uiHelpers", () => ({ createWindow: mocks.createWindow }));
vi.mock("./colorMode", () => ({ onSettingsChanged: () => {}, syncPopupColorMode: async () => {} }));
vi.mock("@/chains/ergo/services/hergmesService", () => ({
  getHeight: vi.fn(),
  submitTransaction: vi.fn()
}));
vi.mock("@/chains/ergo/boxId", () => ({ hasValidBoxIds: mocks.hasValidBoxIds }));
vi.mock("@/database/addressesDbService", () => ({
  addressesDbService: { getByScript: mocks.getByScript }
}));
vi.mock("@/database/migrations", () => ({ runMigrations: mocks.migrate }));
vi.mock("@/common/newFeatures", () => ({
  NEW_FEATURES: ["swap"],
  markFeaturesSeen: mocks.markFeaturesSeen
}));
vi.mock("@/database/unlockSession", () => ({
  clearStaleMask: mocks.clearStaleMask,
  EXPIRY_ALARM: "unlockSession:expiry"
}));
vi.mock("@/database/walletsDbService", () => ({ walletsDbService: {} }));
vi.mock("@/database/connectedDAppsDbService", () => ({
  connectedDAppsDbService: { getByOrigin: mocks.getByOrigin }
}));
vi.mock("./ergoHandlers", () => ({ checkConnection: mocks.checkConnection }));

// transactions are represented by plain strings, or by objects when inputs matter
vi.mock("@fleet-sdk/serializer", () => ({
  serializeTransaction: (tx: unknown) => {
    const isObject = Array.isArray((tx as { inputs?: unknown })?.inputs);
    if (typeof tx !== "string" && !isObject) throw new Error("Invalid transaction");
    const bytes = typeof tx === "string" ? tx : JSON.stringify(tx);
    return { toBytes: () => new TextEncoder().encode(bytes) };
  }
}));

const ORIGIN = "dapp.io";
const TAB_ID = 1;
const WALLET_ID = 1;
const ADDRESS = "9f";

let windowId = 0;

beforeEach(async () => {
  vi.resetModules();
  mocks.handlers.clear();
  mocks.removedListeners.clear();
  mocks.tabRemovedListeners.clear();
  mocks.updateTab.mockReset().mockResolvedValue({});
  mocks.sendMessage.mockReset();
  mocks.createWindow
    .mockReset()
    .mockImplementation(async () => ({ kind: "window", id: ++windowId }));
  mocks.checkConnection.mockReset().mockResolvedValue(false);
  mocks.getByOrigin.mockReset().mockResolvedValue({ origin: ORIGIN, walletId: WALLET_ID });
  mocks.getPlatformInfo.mockReset();
  mocks.setAccessLevel.mockClear();
  mocks.installedListeners.clear();
  mocks.startupListeners.clear();
  mocks.migrate.mockReset().mockResolvedValue(undefined);
  mocks.clearStaleMask.mockReset().mockResolvedValue(undefined);
  mocks.markFeaturesSeen.mockReset().mockResolvedValue(undefined);
  mocks.getByScript.mockReset().mockResolvedValue({ script: ADDRESS, walletId: WALLET_ID });
  mocks.hasValidBoxIds.mockReset().mockReturnValue(true);

  await import("./background");
});

function request(type: InternalRequest, data: Record<string, unknown> = {}, origin = ORIGIN) {
  const handler = mocks.handlers.get(type)!;
  return handler({ data: { ...data, payload: { origin } }, sender: { tabId: TAB_ID } });
}

function signTx(transaction: unknown) {
  return request(InternalRequest.SignTx, { transaction });
}

/** Simulates the connector window loading and answering the pending request. */
async function load(result: unknown) {
  mocks.sendMessage.mockResolvedValueOnce(result);
  await mocks.handlers.get(InternalEvent.Loaded)!({ sender: { tabId: TAB_ID } });
}

function close(id: number) {
  for (const listener of [...mocks.removedListeners]) listener(id);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("connector window queueing", () => {
  it("should open only one window for concurrent requests", async () => {
    signTx("tx1");
    signTx("tx2");
    signTx("tx3");
    await flush();

    expect(mocks.createWindow).toHaveBeenCalledOnce();
  });

  it("should open the next window only after the current one is closed", async () => {
    const first = signTx("tx1");
    const second = signTx("tx2");
    await flush();

    await load("signed1");
    await expect(first).resolves.toBe("signed1");

    // the first window answered but is still open
    await flush();
    expect(mocks.createWindow).toHaveBeenCalledOnce();

    close(windowId);
    await flush();
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);

    await load("signed2");
    close(windowId);
    await expect(second).resolves.toBe("signed2");
  });

  it("should deliver each request to its own window in order", async () => {
    const results = [signTx("tx1"), signTx("tx2"), signTx("tx3")];

    for (let i = 1; i <= 3; i++) {
      await flush();
      await load(`signed${i}`);
      close(windowId);
    }

    await expect(Promise.all(results)).resolves.toEqual(["signed1", "signed2", "signed3"]);

    const transactions = mocks.sendMessage.mock.calls.map(([, data]) => data.transaction);
    expect(transactions).toEqual(["tx1", "tx2", "tx3"]);
    for (const [type, , destination] of mocks.sendMessage.mock.calls) {
      expect(type).toBe(InternalRequest.SignTx);
      expect(destination).toBe("popup");
    }
  });

  it("should queue requests of different types", async () => {
    const tx = signTx("tx");
    const auth = request(InternalRequest.Auth, { address: ADDRESS, message: "hi" });
    const data = request(InternalRequest.SignData, { address: ADDRESS, message: "hi" });
    await flush();

    expect(mocks.createWindow).toHaveBeenCalledOnce();

    await load("signed");
    close(windowId);
    await flush();
    await load("auth");
    close(windowId);
    await flush();
    await load("data");
    close(windowId);

    await expect(Promise.all([tx, auth, data])).resolves.toEqual(["signed", "auth", "data"]);
    expect(mocks.sendMessage.mock.calls.map(([type]) => type)).toEqual([
      InternalRequest.SignTx,
      InternalRequest.Auth,
      InternalRequest.SignData
    ]);
  });

  it("should reject the request and move on if the window is closed before loading", async () => {
    const first = signTx("tx1");
    const second = signTx("tx2");
    await flush();

    close(windowId);
    await expect(first).rejects.toThrow("Connector window closed.");

    await flush();
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);

    await load("signed2");
    close(windowId);
    await expect(second).resolves.toBe("signed2");
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
  });

  it("should ignore unrelated windows being closed", async () => {
    signTx("tx1");
    signTx("tx2");
    await flush();

    close(windowId + 100);
    await flush();

    expect(mocks.createWindow).toHaveBeenCalledOnce();
  });

  it("should release the queue if the window fails to open", async () => {
    mocks.createWindow.mockRejectedValueOnce(new Error("failed to open"));

    const first = signTx("tx1");
    const second = signTx("tx2");

    await expect(first).rejects.toThrow("failed to open");
    await flush();
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);

    await load("signed2");
    close(windowId);
    await expect(second).resolves.toBe("signed2");
  });

  it("should not deliver anything if there are no pending requests", async () => {
    await mocks.handlers.get(InternalEvent.Loaded)!({ sender: { tabId: TAB_ID } });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });
});

describe("connector tab", () => {
  const closeTab = (id: number) => {
    for (const listener of [...mocks.tabRemovedListeners]) listener(id);
  };

  beforeEach(() => {
    mocks.createWindow.mockImplementation(async () => ({ kind: "tab", id: ++windowId }));
  });

  it("should reject the request and go back to the dApp when the tab is closed", async () => {
    const result = signTx("tx");
    await flush();

    close(windowId);
    expect(mocks.updateTab).not.toHaveBeenCalled();

    closeTab(windowId);
    await expect(result).rejects.toThrow("Connector window closed.");
    expect(mocks.updateTab).toHaveBeenCalledExactlyOnceWith(TAB_ID, { active: true });
    expect(mocks.tabRemovedListeners.size).toBe(0);
  });

  it("should open the next request even if the dApp tab is gone", async () => {
    mocks.updateTab.mockRejectedValueOnce(new Error("No tab with id"));
    const first = signTx("tx1");
    const second = signTx("tx2");
    await flush();

    await load("signed1");
    closeTab(windowId);
    await expect(first).resolves.toBe("signed1");
    await flush();
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);

    await load("signed2");
    closeTab(windowId);
    await expect(second).resolves.toBe("signed2");
  });
});

describe("identical requests", () => {
  it("should share the result of a pending connect request", async () => {
    const results = [request(InternalRequest.Connect), request(InternalRequest.Connect)];
    await flush();

    await load(false);
    close(windowId);

    await expect(Promise.all(results)).resolves.toEqual([false, false]);
    expect(mocks.createWindow).toHaveBeenCalledOnce();
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
  });

  it("should share the result of a pending signing request", async () => {
    const results = [signTx("tx"), signTx("tx"), signTx("tx")];
    await flush();

    await load("signed");
    close(windowId);

    await expect(Promise.all(results)).resolves.toEqual(["signed", "signed", "signed"]);
    expect(mocks.createWindow).toHaveBeenCalledOnce();
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
  });

  it("should share the result while queued behind another request", async () => {
    const other = signTx("tx1");
    const results = [signTx("tx2"), signTx("tx2")];
    await flush();

    await load("signed1");
    close(windowId);
    await flush();
    await load("signed2");
    close(windowId);

    await expect(other).resolves.toBe("signed1");
    await expect(Promise.all(results)).resolves.toEqual(["signed2", "signed2"]);
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);
  });

  it("should share rejections", async () => {
    const results = [signTx("tx"), signTx("tx")];
    await flush();

    close(windowId);

    for (const result of results) await expect(result).rejects.toThrow("Connector window closed.");
    expect(mocks.createWindow).toHaveBeenCalledOnce();
  });

  it("should not share results across origins", async () => {
    const first = request(InternalRequest.Connect, {}, "a.io");
    const second = request(InternalRequest.Connect, {}, "b.io");
    await flush();

    await load(true);
    close(windowId);
    await flush();
    await load(false);
    close(windowId);

    await expect(Promise.all([first, second])).resolves.toEqual([true, false]);
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);
  });

  it("should not share results across request types", async () => {
    const args = { address: ADDRESS, message: "hi" };
    const auth = request(InternalRequest.Auth, args);
    const data = request(InternalRequest.SignData, args);
    await flush();

    await load("auth");
    close(windowId);
    await flush();
    await load("data");
    close(windowId);

    await expect(Promise.all([auth, data])).resolves.toEqual(["auth", "data"]);
  });

  it("should prompt again for an identical request made after the first settled", async () => {
    const first = signTx("tx");
    await flush();
    await load("refused");
    await expect(first).resolves.toBe("refused");
    close(windowId);

    const second = signTx("tx");
    await flush();
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);

    await load("signed");
    close(windowId);
    await expect(second).resolves.toBe("signed");
  });
});

describe("service worker keep alive", () => {
  afterEach(() => vi.useRealTimers());

  it("should keep the worker alive only while requests are pending", async () => {
    vi.useFakeTimers();

    const first = signTx("tx1");
    const second = signTx("tx2");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.getPlatformInfo).toHaveBeenCalledTimes(3);

    await load("signed1");
    close(windowId);
    await expect(first).resolves.toBe("signed1");

    // the second request is still pending
    mocks.getPlatformInfo.mockClear();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.getPlatformInfo).toHaveBeenCalledOnce();

    await load("signed2");
    close(windowId);
    await expect(second).resolves.toBe("signed2");

    mocks.getPlatformInfo.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.getPlatformInfo).not.toHaveBeenCalled();
  });

  it("should not keep the worker alive for requests that don't open a window", async () => {
    vi.useFakeTimers();

    await signTx({ inputs: "invalid" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.getPlatformInfo).not.toHaveBeenCalled();
  });
});

describe("transaction validation", () => {
  it("should reject transactions that can't be serialized without opening a window", async () => {
    await expect(signTx({ inputs: "invalid" })).resolves.toEqual({
      success: false,
      error: { code: -1, info: "Invalid transaction." }
    });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });
});

describe("box id validation", () => {
  it.each([
    ["sign_tx", InternalRequest.SignTx, {}],
    ["sign_tx_inputs", InternalRequest.SignTxInputs, { indexes: [0] }]
  ])("%s should reject boxes that don't match their ids", async (_, type, args) => {
    mocks.hasValidBoxIds.mockReturnValue(false);

    await expect(request(type, { transaction: { inputs: [{}] }, ...args })).resolves.toEqual({
      success: false,
      error: { code: -1, info: "Box contents don't match their ids." }
    });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });
});

describe("input signing", () => {
  const txWithInputs = (count: number) => ({ inputs: Array.from({ length: count }, () => ({})) });

  function signInputs(transaction: unknown, indexes: unknown) {
    return request(InternalRequest.SignTxInputs, { transaction, indexes });
  }

  it("should open a window and deliver the request to the popup", async () => {
    const transaction = txWithInputs(3);
    const result = signInputs(transaction, [2, 0]);
    await flush();

    await load("signed");
    close(windowId);

    await expect(result).resolves.toBe("signed");
    const [type, data] = mocks.sendMessage.mock.calls[0];
    expect(type).toBe(InternalRequest.SignTxInputs);
    expect(data.indexes).toEqual([2, 0]);
  });

  it.each([
    ["no transaction", undefined, [0]],
    ["no indexes", txWithInputs(1), undefined],
    ["empty indexes", txWithInputs(1), []]
  ])("should reject requests with %s", async (_, transaction, indexes) => {
    await expect(signInputs(transaction, indexes)).resolves.toEqual({
      success: false,
      error: { code: -1, info: "Invalid params." }
    });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });

  it.each([
    ["out of range", [2]],
    ["negative", [-1]],
    ["non-integer", [0.5]],
    ["duplicated", [0, 0]]
  ])("should reject %s indexes", async (_, indexes) => {
    await expect(signInputs(txWithInputs(2), indexes)).resolves.toEqual({
      success: false,
      error: { code: -1, info: "Invalid input indexes." }
    });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });

  it("should not share results across different indexes", async () => {
    const transaction = txWithInputs(2);
    const first = signInputs(transaction, [0]);
    const second = signInputs(transaction, [1]);
    await flush();

    await load("signed0");
    close(windowId);
    await flush();
    await load("signed1");
    close(windowId);

    await expect(Promise.all([first, second])).resolves.toEqual(["signed0", "signed1"]);
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);
  });
});

describe("transaction signers", () => {
  const transaction = { inputs: [{}, {}] };

  function signTxWith(signers: unknown) {
    return request(InternalRequest.SignTx, { transaction, options: { signers } });
  }

  it("should deliver valid signers to the popup", async () => {
    const signers = { 0: ADDRESS, 1: null };
    const result = signTxWith(signers);
    await flush();

    await load("signed");
    close(windowId);

    await expect(result).resolves.toBe("signed");
    const [type, data] = mocks.sendMessage.mock.calls[0];
    expect(type).toBe(InternalRequest.SignTx);
    expect(data.options.signers).toEqual(signers);
  });

  it.each([
    ["non-object signers", "9f", "Invalid signers."],
    ["array signers", [ADDRESS], "Invalid signers."],
    ["out of range indexes", { 2: ADDRESS }, "Invalid signer input index."],
    ["negative indexes", { "-1": ADDRESS }, "Invalid signer input index."],
    ["non-integer indexes", { "0.5": ADDRESS }, "Invalid signer input index."],
    ["zero-padded indexes", { "01": ADDRESS }, "Invalid signer input index."],
    ["non-string addresses", { 0: 1 }, "Invalid signer address."]
  ])("should reject %s", async (_, signers, info) => {
    await expect(signTxWith(signers)).resolves.toEqual({
      success: false,
      error: { code: -1, info }
    });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });

  it("should reject addresses from other wallets", async () => {
    mocks.getByScript.mockResolvedValue({ script: ADDRESS, walletId: WALLET_ID + 1 });

    await expect(signTxWith({ 0: ADDRESS })).resolves.toEqual({
      success: false,
      error: { code: -1, info: "The address is not associated with the connected wallet." }
    });
    expect(mocks.createWindow).not.toHaveBeenCalled();
  });

  it("should not share results across different signers", async () => {
    const first = signTxWith({ 0: ADDRESS });
    const second = signTxWith({ 0: null });
    await flush();

    await load("signed0");
    close(windowId);
    await flush();
    await load("signed1");
    close(windowId);

    const results = await Promise.all([first, second]);
    expect(results.sort()).toEqual(["signed0", "signed1"]);
    expect(mocks.createWindow).toHaveBeenCalledTimes(2);
  });
});

describe("transaction submission", () => {
  it("should reject malformed transactions before submitting them", async () => {
    const result = request(InternalRequest.SubmitTransaction, {
      transaction: { inputs: "invalid" }
    });

    await expect(result).resolves.toEqual({
      success: false,
      error: { code: -1, info: "Invalid signed transaction." }
    });
  });

  it("should reject transactions whose id doesn't match", async () => {
    const transaction = { id: "aa".repeat(32), inputs: [], dataInputs: [], outputs: [] };

    await expect(request(InternalRequest.SubmitTransaction, { transaction })).resolves.toEqual({
      success: false,
      error: { code: -1, info: "Invalid signed transaction." }
    });
  });
});

describe("storage access", () => {
  it("should restrict storage.local to trusted contexts on startup", () => {
    expect(mocks.setAccessLevel).toHaveBeenCalledExactlyOnceWith({
      accessLevel: "TRUSTED_CONTEXTS"
    });
  });
});

describe("unlock session", () => {
  it("should clear a stale mask on browser start and on install or update", () => {
    expect(mocks.clearStaleMask).not.toHaveBeenCalled();

    for (const listener of mocks.startupListeners) listener();
    expect(mocks.clearStaleMask).toHaveBeenCalledOnce();

    for (const listener of mocks.installedListeners) listener({ reason: "update" });
    expect(mocks.clearStaleMask).toHaveBeenCalledTimes(2);
  });
});

describe("new features", () => {
  it("should mark every new feature as seen on a fresh install", () => {
    for (const listener of mocks.installedListeners) listener({ reason: "install" });
    expect(mocks.markFeaturesSeen).toHaveBeenCalledExactlyOnceWith(["swap"]);
  });

  it("should leave them new to users updating from an earlier version", () => {
    for (const listener of mocks.installedListeners) listener({ reason: "update" });
    expect(mocks.markFeaturesSeen).not.toHaveBeenCalled();
  });
});

describe("wallet storage migration", () => {
  it("should migrate wallets when the extension is installed or updated", () => {
    expect(mocks.migrate).not.toHaveBeenCalled();

    for (const listener of mocks.installedListeners) listener({ reason: "update" });
    expect(mocks.migrate).toHaveBeenCalledOnce();
  });

  it("should log a failed migration", async () => {
    const { log } = await import("@/common/logger");
    const logError = vi.spyOn(log, "error").mockImplementation(() => {});
    const error = new Error("IndexedDB unavailable");
    mocks.migrate.mockRejectedValueOnce(error);

    for (const listener of mocks.installedListeners) listener({ reason: "update" });
    await flush();
    expect(logError).toHaveBeenCalledExactlyOnceWith(error);
  });
});
