import type { BrowserContext } from "@playwright/test";
import { expect, fundWallet, test } from "../fixtures/test";
import { WALLET_A } from "../fixtures/wallets";
import { DAPP_HOST, DAPP_ORIGIN } from "../mocks/services";
import { clickToClose, expectRequestFrom, invoke, withConnectorWindow } from "../pages/connector";

function activeTabs(context: BrowserContext) {
  return context.serviceWorkers()[0].evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true });
    return tabs.map((tab) => tab.url);
  });
}

test.describe("connector on Android", () => {
  test.beforeEach(async ({ context, chain, popup, dapp }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);

    // the last tab, which the browser would pick after closing the connector
    await context.newPage();
    await dapp.bringToFront();

    await context.serviceWorkers()[0].evaluate(() => {
      const info = { os: "android", arch: "arm64", nacl_arch: "arm" };
      chrome.runtime.getPlatformInfo = ((callback?: (value: unknown) => void) =>
        callback ? callback(info) : Promise.resolve(info)) as never;
    });
  });

  test("opens requests in a tab and returns to the dApp", async ({ context, dapp }) => {
    const { win, result } = await withConnectorWindow(context, "connect", () =>
      invoke(dapp, () => window.ergoConnector.nautilus.connect())
    );

    const windowType = await win.evaluate(async () => (await chrome.windows.getCurrent()).type);
    expect(windowType).toBe("normal");

    await win.setViewportSize({ width: 360, height: 480 });
    const connect = win.getByRole("button", { name: "Connect", exact: true });
    await expect(connect).toBeInViewport({ ratio: 1 });

    await win.getByRole("button", { name: /Alice/ }).click();
    await clickToClose(connect);

    expect(await result).toEqual({ ok: true, value: true });
    await expect.poll(() => activeTabs(context)).toContain(`${DAPP_ORIGIN}/`);
  });

  test("refuses the request when the tab is closed", async ({ context, dapp }) => {
    const { win, result } = await withConnectorWindow(context, "connect", () =>
      invoke(dapp, () => window.ergoConnector.nautilus.connect())
    );

    await expectRequestFrom(win, DAPP_HOST);
    await win.close({ runBeforeUnload: true });

    expect(await result).toEqual({ ok: true, value: false });
    await expect.poll(() => activeTabs(context)).toContain(`${DAPP_ORIGIN}/`);
  });

  // mobile browsers can discard a tab without firing `beforeunload`
  test("recovers when the tab is gone without notice", async ({ context, dapp }) => {
    const connect = () => invoke(dapp, () => window.ergoConnector.nautilus.connect());
    const first = await withConnectorWindow(context, "connect", connect);

    await expectRequestFrom(first.win, DAPP_HOST);
    await first.win.close();
    expect(await first.result).toMatchObject({ ok: false });
    await expect.poll(() => activeTabs(context)).toContain(`${DAPP_ORIGIN}/`);

    const second = await withConnectorWindow(context, "connect", connect);
    await second.win.getByRole("button", { name: /Alice/ }).click();
    await clickToClose(second.win.getByRole("button", { name: "Connect", exact: true }));
    expect(await second.result).toEqual({ ok: true, value: true });
  });
});
