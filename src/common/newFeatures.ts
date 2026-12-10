import { storage } from "webextension-polyfill";

/**
 * Features flagged as new until the user opens them. A fresh install marks them all as seen, so
 * only users who had Nautilus before a feature shipped get the flag. Drop a feature from here once
 * it isn't new anymore.
 */
export const NEW_FEATURES = ["swap"] as const;
export type NewFeature = (typeof NEW_FEATURES)[number];

export const SEEN_FEATURES_KEY = "seenFeatures";

export async function getSeenFeatures(): Promise<string[]> {
  const stored = await storage.local.get(SEEN_FEATURES_KEY);
  return parseSeenFeatures(stored[SEEN_FEATURES_KEY]);
}

export function parseSeenFeatures(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((f): f is string => typeof f === "string") : [];
}

export async function markFeaturesSeen(features: readonly string[]): Promise<void> {
  const seen = await getSeenFeatures();
  const unseen = features.filter((f) => !seen.includes(f));
  if (unseen.length) await storage.local.set({ [SEEN_FEATURES_KEY]: [...seen, ...unseen] });
}
