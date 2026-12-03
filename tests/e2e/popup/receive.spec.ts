import type { Locator, Page } from "@playwright/test";
import { expect, fundWallet, test } from "../fixtures/test";
import { addressOf, WALLET_A } from "../fixtures/wallets";
import { connectDapp, invoke } from "../pages/connector";

/** Address rows in the receive screen, newest first. */
function addressRows(page: Page): Locator {
  return page
    .getByRole("checkbox")
    .locator("xpath=ancestor::div[contains(@class, 'justify-between')][1]");
}

function shorten(address: string) {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

function shortenHeader(address: string) {
  return `${address.slice(0, 5)}…${address.slice(-5)}`;
}

test.describe("receive", () => {
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.navigate("receive");
  });

  test("shows the default address and the address list", async ({ popup }) => {
    const page = popup.page;
    const [addr0, addr1, addr2] = await Promise.all([0, 1, 2].map((i) => addressOf(WALLET_A, i)));

    await expect(page.getByText("Default address")).toBeVisible();
    await expect(page.getByText(addr0)).toBeVisible();

    const rows = addressRows(page);
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText(shorten(addr2));
    await expect(rows.nth(0)).toContainText("Unused");
    await expect(rows.nth(1)).toContainText(shorten(addr1));
    await expect(rows.nth(1)).toContainText(/2\.50* ERG/);
    await expect(rows.nth(2)).toContainText(shorten(addr0));
    await expect(page.locator("[data-address-index]")).toHaveText(["#2", "#1", "#0"]);
    await expect(rows.nth(2)).toContainText(/10(\.0+)? ERG\s*\+2/);

    await expect(rows.nth(2).getByRole("checkbox")).toBeChecked();
  });

  test("filters addresses", async ({ popup }) => {
    const page = popup.page;
    const rows = addressRows(page);

    await page.getByRole("tab", { name: "Active" }).click();
    await expect(rows).toHaveCount(2);
    // can't derive new addresses while filtering active ones
    await expect(page.locator("button:has(svg.lucide-circle-plus)")).toBeDisabled();

    await page.getByRole("tab", { name: "Unused" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Unused");

    await page.getByRole("tab", { name: "All" }).click();
    await expect(rows).toHaveCount(3);
  });

  test("derives new addresses", async ({ popup }) => {
    const page = popup.page;
    const rows = addressRows(page);
    await expect(rows).toHaveCount(3);

    await page.locator("button:has(svg.lucide-circle-plus)").click();

    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText(shorten(await addressOf(WALLET_A, 3)));
    await expect(rows.first()).toContainText("Unused");

    // persisted
    await page.reload();
    await expect(rows).toHaveCount(4);
  });

  test("changes the default address", async ({ popup, context, dapp }) => {
    const page = popup.page;
    const addr1 = await addressOf(WALLET_A, 1);

    await addressRows(page).nth(1).getByRole("button").first().click();

    await expect(addressRows(page).nth(1).getByRole("checkbox")).toBeChecked();
    await expect(page.getByText(addr1, { exact: true })).toBeVisible();

    // the dApp change address follows the default address
    await connectDapp(context, dapp, WALLET_A.name);
    expect(await invoke(dapp, () => window.ergo.get_change_address())).toEqual({
      ok: true,
      value: addr1
    });
  });

  test("copies an address to the clipboard", async ({ popup }) => {
    const page = popup.page;
    const addr2 = await addressOf(WALLET_A, 2);

    const copy = addressRows(page).first().getByRole("button", { name: "Copy" });
    await copy.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Copy");

    await copy.click();
    // tooltip stays open with the feedback, then resets
    await expect(page.getByRole("tooltip")).toHaveText("Copied");
    await expect(addressRows(page).first().getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveText("Copy", { timeout: 5_000 });

    // extension pages can't be granted clipboard-read, so paste it somewhere instead
    await page.evaluate(() =>
      document.body.appendChild(document.createElement("textarea")).focus()
    );
    await page.keyboard.press("ControlOrMeta+V");
    await expect(page.locator("body > textarea")).toHaveValue(addr2);
  });

  test("copies the default address from the header", async ({ popup }) => {
    const page = popup.page;
    const addr0 = await addressOf(WALLET_A, 0);
    const addr1 = await addressOf(WALLET_A, 1);
    const header = page.locator("[data-header-address]");

    await expect(header).toHaveText(shortenHeader(addr0));

    await expect(header.locator("svg")).toHaveCount(0);
    await header.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Copy address");

    await header.click();
    await expect(header.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveText("Copied");
    await expect(popup.walletSwitcher).toHaveAttribute("aria-expanded", "false");

    await page.evaluate(() =>
      document.body.appendChild(document.createElement("textarea")).focus()
    );
    await page.keyboard.press("ControlOrMeta+V");
    await expect(page.locator("body > textarea")).toHaveValue(addr0);

    await addressRows(page).nth(1).getByRole("button").first().click();
    await expect(header).toHaveText(shortenHeader(addr1));
  });

  test("shows an address QR code", async ({ popup }) => {
    const page = popup.page;
    const addr2 = await addressOf(WALLET_A, 2);

    await addressRows(page).first().locator("svg.lucide-qr-code").click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Address QR code");
    await expect(dialog).toContainText(addr2.slice(0, 9));
    await expect(dialog).toContainText(addr2.slice(-9));
  });

  test("shows the current unused address when avoiding address reuse", async ({ popup }) => {
    const page = popup.page;

    // the setting has no UI anymore, but wallets that enabled it before keep it
    await page.evaluate(async () => {
      const items = await chrome.storage.local.get<Record<string, { settings: object }>>(null);
      for (const [key, wallet] of Object.entries(items)) {
        if (!key.startsWith("wallet:")) continue;
        const settings = { ...wallet.settings, avoidAddressReuse: true };
        await chrome.storage.local.set({ [key]: { ...wallet, settings } });
      }
    });

    await expect(page.getByText("Current address")).toBeVisible();
    await expect(page.getByText(await addressOf(WALLET_A, 2), { exact: true })).toBeVisible();
  });
});
