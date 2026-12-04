import { isDefined } from "@fleet-sdk/common";
import { EXT_ENTRY_ROOT } from "../constants/extension";
import { browser } from "./browser";

const POPUP_SIZE = { width: 365, height: 660 };

export async function getBoundsForTabWindow(tabId?: number) {
  if (!browser || !tabId) return undefined;

  const tab = await browser.tabs.get(tabId);
  if (!tab?.windowId) return undefined;

  const window = await browser.windows.get(tab.windowId);
  if (!window) return undefined;

  return { width: window.width, left: window.left, top: window.top };
}

export type ConnectorWindow = { kind: "window" | "tab"; id?: number };

/** Opens the connector in a popup window, or in a tab where popup windows aren't available. */
export async function createWindow(tabId?: number): Promise<ConnectorWindow> {
  if (!browser) throw Error("Browser API is not available");

  const url = browser.runtime.getURL(`${EXT_ENTRY_ROOT}/connector/index.html`);
  const { os } = await browser.runtime.getPlatformInfo();
  // Android browsers may expose `windows.create` without supporting popup windows
  const useTab = os === "android" || !browser.windows?.create;
  if (useTab) {
    const { id } = await browser.tabs.create({ url, active: true });
    return { kind: "tab", id };
  }

  const bounds = await getBoundsForTabWindow(tabId);
  const { id } = await browser.windows.create({
    ...POPUP_SIZE,
    focused: true,
    type: "popup",
    url,
    left:
      isDefined(bounds?.width) && isDefined(bounds.left)
        ? bounds?.width + bounds?.left - (POPUP_SIZE.width + 10)
        : undefined,
    top: isDefined(bounds?.top) ? bounds?.top + 50 : undefined
  });

  return { kind: "window", id };
}
