import { computed, inject, ref } from "vue";
import { defineStore } from "pinia";
import { storage, type Storage } from "webextension-polyfill";
import { PRELOADED_SEEN_FEATURES } from "@/boot/preload";
import { log } from "@/common/logger";
import {
  markFeaturesSeen,
  type NewFeature,
  parseSeenFeatures,
  SEEN_FEATURES_KEY
} from "@/common/newFeatures";

// a store, so views mounted after the preload still see features marked since then
const useSeenFeatures = defineStore("seenFeatures", () => {
  const seen = ref(inject(PRELOADED_SEEN_FEATURES, [] as string[]));

  storage.onChanged.addListener((changes: Record<string, Storage.StorageChange>, area: string) => {
    if (area === "local" && SEEN_FEATURES_KEY in changes)
      seen.value = parseSeenFeatures(changes[SEEN_FEATURES_KEY].newValue);
  });

  return { seen };
});

export function useNewFeature(feature: NewFeature) {
  const store = useSeenFeatures();

  return {
    isNew: computed(() => !store.seen.includes(feature)),
    markSeen: () => markFeaturesSeen([feature]).catch((e) => log.error(e))
  };
}
