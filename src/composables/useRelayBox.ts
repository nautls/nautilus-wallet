import { computed, type Ref, shallowRef, watch } from "vue";
import type { Box } from "@fleet-sdk/common";
import type { BoxView } from "@hergmes/sdk";
import { useRelayStore } from "@/stores/relayStore";

/**
 * Follows the box holding the singleton `tokenId`, as `pick` finds it with the mempool applied,
 * while the calling component is mounted. `spendable` holds one such box but for a moment after a
 * block that confirmed another spend than the pending one: confirmed boxes come first, and the
 * pending one's parent is then gone.
 */
export function useRelayBox<T extends Box>(
  tokenId: string,
  pick: (view: BoxView) => Box | undefined
): { box: Ref<T | undefined>; loading: Ref<boolean> } {
  const relayStore = useRelayStore();
  const box = shallowRef<T>();
  /** Whether the first read is over, whatever its outcome; reconnects don't reset it. */
  const settled = shallowRef(false);

  watch(
    () => relayStore.relay,
    (relay, _, onCleanup) => {
      box.value = undefined;
      // without a relay there is nothing to wait for
      settled.value = !relay;
      if (!relay) return;

      const subscription = relay.subscribe({ tokenId });
      subscription.subscribe(({ phase, boxes }) => {
        if (phase !== "snapshot" && phase !== "catching_up") settled.value = true;
        const picked = phase === "live" && boxes ? pick(boxes) : undefined;
        // a block can briefly come before the overlay that goes with it, leaving none; and each
        // message makes new box objects, so only another box replaces the current one
        if (picked && picked.boxId !== box.value?.boxId) box.value = picked as T;
      });
      onCleanup(() => subscription.close());
    },
    { immediate: true }
  );

  return { box, loading: computed(() => !settled.value) };
}
