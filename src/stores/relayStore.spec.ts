import { reactive } from "vue";
import type { Checkpoint, ClientMessage, SubscriptionState } from "@hergmes/sdk";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbContext } from "@/database/dbContext";
import { MockSocket } from "../../tests/unit/mocks/relaySocket";
import { useRelayStore } from "./relayStore";

const mocks = vi.hoisted(() => ({
  settings: undefined as unknown as { relayUrl: string },
  checkpoints: new Map<string, { key: string; checkpoint: Checkpoint }>()
}));

vi.mock("./appStore", () => ({ useAppStore: () => ({ settings: mocks.settings }) }));
vi.mock("@/database/dbContext", () => ({
  dbContext: {
    relayCheckpoints: {
      get: async (key: string) => mocks.checkpoints.get(key),
      put: async (row: { key: string; checkpoint: Checkpoint }) => {
        mocks.checkpoints.set(row.key, row);
      }
    }
  }
}));
vi.mock("@/chains/ergo/services/hergmesService", () => ({
  isSupportedRelayVersion: () => true,
  NO_RELAY_MESSAGE: "No relay server is set. Set one in settings."
}));

const KEY = { template: "d803" };
const AS_OF = { height: 1, headerId: "f".repeat(64) };

/** Takes the key, as the relay does: `subscribed`, then the mempool's effect on it. */
function accept(message: ClientMessage, socket: MockSocket) {
  if (message.op !== "subscribe") return;
  socket.receive({ type: "subscribed", id: message.id, key: message.key });
  socket.receive({ type: "mempool", key: message.key, lastChange: message.from, pending: [] });
}

function refuse(message: ClientMessage, socket: MockSocket) {
  if (message.op !== "subscribe") return;
  socket.receive({ type: "rejected", id: message.id, key: message.key, reason: "too_many_boxes" });
}

const ops = (op: ClientMessage["op"], sent = MockSocket.sent) =>
  sent.filter((m) => m.op === op).length;

describe("readBoxes", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.settings = reactive({ relayUrl: "https://relay.test" });
    MockSocket.install();
    MockSocket.respond = accept;
    // the key's snapshot, read over REST before it subscribes
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ asOf: AS_OF, items: [], nextCursor: null }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the key held, so later reads reuse its subscription", async () => {
    const store = useRelayStore();

    await store.readBoxes(KEY);
    await store.readBoxes(KEY);

    expect(ops("subscribe")).toBe(1);
    expect(ops("unsubscribe")).toBe(0);
  });

  it("lets a refused key go, so the next read tries again", async () => {
    const store = useRelayStore();
    MockSocket.respond = refuse;

    await expect(store.readBoxes(KEY)).rejects.toThrow("too_many_boxes");
    expect(ops("unsubscribe")).toBe(1);

    MockSocket.respond = accept;
    await store.readBoxes(KEY);
    expect(ops("subscribe")).toBe(2);
  });

  it("subscribes again to a key refused while no read waited on it", async () => {
    const store = useRelayStore();
    await store.readBoxes(KEY);
    MockSocket.last.receive({ type: "rejected", key: KEY, reason: "too_many_boxes" });

    await store.readBoxes(KEY);

    expect(ops("unsubscribe")).toBe(1);
    expect(ops("subscribe")).toBe(2);
  });

  it("holds the key again on a new relay", async () => {
    const store = useRelayStore();

    await store.readBoxes(KEY);
    mocks.settings.relayUrl = "https://other.test";
    await store.readBoxes(KEY);

    const [first, second] = MockSocket.sockets;
    expect(MockSocket.sockets.map((s) => new URL(s.url).host)).toEqual([
      "relay.test",
      "other.test"
    ]);
    expect(ops("subscribe", first.sent)).toBe(1);
    expect(ops("subscribe", second.sent)).toBe(1);
  });

  it("throws with no relay set", async () => {
    mocks.settings.relayUrl = "";
    await expect(useRelayStore().readBoxes(KEY)).rejects.toThrow("No relay server is set");
  });
});

describe("follow", () => {
  const ID = "template:d803";
  const BOX = {
    boxId: "a".repeat(64),
    transactionId: "b".repeat(64),
    index: 0,
    value: "1000",
    ergoTree: "0008cd03",
    creationHeight: 1,
    inclusionHeight: 1,
    assets: [],
    additionalRegisters: {}
  };

  beforeEach(() => {
    setActivePinia(createPinia());
    mocks.settings = reactive({ relayUrl: "https://relay.test" });
    mocks.checkpoints.clear();
    MockSocket.install();
    MockSocket.respond = accept;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ asOf: AS_OF, items: [BOX], nextCursor: null }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const untilLive = (store: ReturnType<typeof useRelayStore>) => {
    const states: SubscriptionState[] = [];
    const stop = store.follow(KEY, (state) => states.push(state));
    return {
      stop,
      live: vi.waitFor(() => {
        const live = states.find((s) => s.phase === "live");
        if (!live) throw new Error("not live");
        return live;
      })
    };
  };

  it("saves a checkpoint once live", async () => {
    const { live } = untilLive(useRelayStore());
    await live;

    await vi.waitFor(() => expect(mocks.checkpoints.get(ID)?.checkpoint.lastChange).toEqual(AS_OF));
    expect(mocks.checkpoints.get(ID)?.checkpoint.boxes.map((b) => b.boxId)).toEqual([BOX.boxId]);
  });

  it("resumes from the saved checkpoint, with no snapshot read", async () => {
    mocks.checkpoints.set(ID, {
      key: ID,
      checkpoint: { key: KEY, lastChange: AS_OF, boxes: [BOX] }
    });

    const { live } = untilLive(useRelayStore());
    const state = await live;

    expect(fetch).not.toHaveBeenCalled();
    expect(MockSocket.sent.find((m) => m.op === "subscribe")).toEqual(
      expect.objectContaining({ from: AS_OF })
    );
    expect(state.boxes?.confirmed.map((b) => b.boxId)).toEqual([BOX.boxId]);
  });

  it("saves one checkpoint per change for a key followed twice", async () => {
    const put = vi.spyOn(dbContext.relayCheckpoints, "put");
    const store = useRelayStore();
    store.follow(KEY, () => {});
    await untilLive(store).live;

    expect(put).toHaveBeenCalledTimes(1);
  });

  it("resumes a key held twice from its checkpoint, whichever holder is first", async () => {
    mocks.checkpoints.set(ID, {
      key: ID,
      checkpoint: { key: KEY, lastChange: AS_OF, boxes: [BOX] }
    });
    const store = useRelayStore();
    store.follow(KEY, () => {});
    const { live } = untilLive(store);
    await live;

    expect(ops("subscribe")).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(MockSocket.sent.find((m) => m.op === "subscribe")).toEqual(
      expect.objectContaining({ from: AS_OF })
    );
  });

  it("reads the checkpoint once for a key followed twice", async () => {
    const get = vi.spyOn(dbContext.relayCheckpoints, "get");
    const store = useRelayStore();
    await untilLive(store).live;

    const states: SubscriptionState[] = [];
    store.follow(KEY, (state) => states.push(state));
    await vi.waitFor(() => expect(states.at(-1)?.phase).toBe("live"));

    expect(get).toHaveBeenCalledTimes(1);
    expect(ops("subscribe")).toBe(1);
  });

  it("keeps the key for the follower left when the other lets go", async () => {
    const store = useRelayStore();
    const first = untilLive(store);
    await first.live;
    const states: SubscriptionState[] = [];
    const stop = store.follow(KEY, (state) => states.push(state));
    await vi.waitFor(() => expect(states.length).toBeGreaterThan(0));

    first.stop();
    await Promise.resolve();
    expect(ops("unsubscribe")).toBe(0);

    stop();
    await vi.waitFor(() => expect(ops("unsubscribe")).toBe(1));
  });

  it("tries a key the relay refused again for a new follower, and for the others too", async () => {
    MockSocket.respond = refuse;
    const store = useRelayStore();
    const first: SubscriptionState[] = [];
    store.follow(KEY, (state) => first.push(state));
    await vi.waitFor(() => expect(first.at(-1)?.phase).toBe("rejected"));

    MockSocket.respond = accept;
    const { live } = untilLive(store);
    await live;

    expect(ops("subscribe")).toBe(2);
    await vi.waitFor(() => expect(first.at(-1)?.phase).toBe("live"));
  });

  it("subscribes to nothing once let go before its checkpoint was read", async () => {
    const store = useRelayStore();
    const stop = store.follow(KEY, () => {});
    stop();
    // read after the first one, so it subscribes only once the first read was handled
    store.follow({ template: "d804" }, () => {});

    await vi.waitFor(() => expect(ops("subscribe")).toBe(1));
    expect(MockSocket.sent.find((m) => m.op === "subscribe")).toEqual(
      expect.objectContaining({ key: { template: "d804" } })
    );
    // nor read a snapshot for it
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
