import type { Storage } from "webextension-polyfill";
import { browser } from "@/common/browser";
import type { Settings } from "@/stores/appStore";
import { log } from "@/common/logger";
import { EXT_ENTRY_ROOT } from "@/constants/extension";
import { getSettings } from "./settings";

/**
 * URL of an extension page tagged with the stored color mode. The page applies it from the URL
 * before first paint, so it never flashes in the system's scheme while its bundle loads.
 */
export async function pageUrl(page: "popup" | "connector"): Promise<string> {
  const { colorMode } = await getSettings().catch(() => ({ colorMode: "auto" }));
  const query = colorMode === "auto" ? "" : `?colorMode=${colorMode}`;
  return `${EXT_ENTRY_ROOT}/${page}/index.html${query}`;
}

/** Points the toolbar popup and the side panel at a URL tagged with the stored color mode. */
export async function syncPopupColorMode() {
  if (!browser) return;

  const path = await pageUrl("popup");
  await browser.action.setPopup({ popup: path });
  if (import.meta.env.TARGET === "firefox") {
    await browser.sidebarAction.setPanel({ panel: browser.runtime.getURL(path) });
  } else {
    await chrome.sidePanel.setOptions({ path });
  }
}

/** Re-syncs only on a color mode change: a new side panel path may reload an open panel. */
export function onSettingsChanged(changes: Record<string, Storage.StorageChange>) {
  const change = changes.settings;
  if (!change || colorModeOf(change.oldValue) === colorModeOf(change.newValue)) return;

  syncPopupColorMode().catch((e) => log.error(e));
}

function colorModeOf(raw: unknown): unknown {
  if (typeof raw !== "string") return undefined;
  try {
    return (JSON.parse(raw) as Partial<Settings>).colorMode ?? "auto";
  } catch {
    return undefined;
  }
}
