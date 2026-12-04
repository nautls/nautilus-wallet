import { StorageSerializers } from "@vueuse/core";
import { omit } from "es-toolkit";
import { storage } from "webextension-polyfill";
import type { Settings } from "@/stores/appStore";
import { DEFAULT_SETTINGS } from "@/constants/settings";
import { isListedRelay } from "@/common/relays";

const serializer = StorageSerializers.object;
const SETTINGS_KEY = "settings";

/** Keys of former settings, dropped wherever settings are read. */
const LEGACY_KEYS = ["graphQLServer", "zeroConf"];

/** Public gateways that no longer serve content to apps. */
const RETIRED_IPFS_GATEWAYS = /^https?:\/\/(ipfs\.io|dweb\.link)(\/|$)/i;

/**
 * Get the settings from the storage
 */
export async function getSettings(): Promise<Settings> {
  const storedData = await storage.local.get(SETTINGS_KEY);
  const raw = storedData[SETTINGS_KEY] as string | undefined;
  const settings = raw ? serializer.read(raw) : {};

  return mergeSettings(settings, DEFAULT_SETTINGS);
}

/**
 * Stored settings over the defaults, less the legacy keys either may still hold. A relay set
 * before relays were listed is added to the custom ones, so the relay in use is always listed.
 * A retired IPFS gateway is replaced by the default one.
 */
export function mergeSettings(stored: Partial<Settings>, defaults: Settings): Settings {
  const merged = omit(
    { ...defaults, ...stored } as Record<string, unknown>,
    LEGACY_KEYS
  ) as Settings;
  if (merged.relayUrl && !isListedRelay(merged.relayUrl, merged.customRelays)) {
    merged.customRelays = [...merged.customRelays, merged.relayUrl];
  }

  if (RETIRED_IPFS_GATEWAYS.test(merged.ipfsGateway.trim())) {
    merged.ipfsGateway = DEFAULT_SETTINGS.ipfsGateway;
  }

  return merged;
}
