import { describe, expect, it, vi } from "vitest";
import { useRelayBox } from "./useRelayBox";

type Listener = (state: { phase: string; boxes?: { spendable: { boxId: string }[] } }) => void;

const mocks = vi.hoisted(() => ({
  relay: undefined as object | undefined,
  listener: undefined as Listener | undefined
}));

vi.mock("@/stores/relayStore", () => ({ useRelayStore: () => mocks }));

function relayWith() {
  return {
    subscribe: () => ({
      subscribe: (listener: Listener) => (mocks.listener = listener),
      close: () => {}
    })
  };
}

describe("useRelayBox", () => {
  it("isn't loading without a relay", () => {
    mocks.relay = undefined;
    const { box, loading } = useRelayBox("a".repeat(64), (view) => view.spendable[0]);

    expect(loading.value).toBe(false);
    expect(box.value).toBeUndefined();
  });

  it("loads until the relay is past its snapshot, then holds the box picked", () => {
    mocks.relay = relayWith();
    const { box, loading } = useRelayBox("a".repeat(64), (view) => view.spendable[0]);
    expect(loading.value).toBe(true);

    mocks.listener?.({ phase: "snapshot" });
    expect(loading.value).toBe(true);

    mocks.listener?.({ phase: "live", boxes: { spendable: [{ boxId: "bank" }] } });
    expect(loading.value).toBe(false);
    expect(box.value?.boxId).toBe("bank");
  });
});
