import type { Locator, Page } from "@playwright/test";
import { expect, fundWallet, test } from "../fixtures/test";
import { addressOf, TEST_TOKEN, WALLET_A } from "../fixtures/wallets";
import { connectDapp, invoke } from "../pages/connector";

/** Address rows in the receive screen, newest first. */
function addressRows(page: Page): Locator {
  return page.locator("[data-address-row]");
}

async function setDefaultAddress(page: Page, row: Locator) {
  await row.locator("[data-address-menu]").click();
  await page.locator("[data-set-default]").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

function shorten(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-6)}`;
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

  test("goes back to the assets screen", async ({ popup }) => {
    const page = popup.page;
    const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText("Receive");
    await expect(popup.navLink("assets")).toHaveAttribute("aria-current", "page");

    await breadcrumb.getByRole("link", { name: "Assets" }).click();
    await expect(page.locator("#assets-receive")).toBeVisible();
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
    await expect(rows.nth(1)).toContainText(/\$\s?5\.00/);
    await expect(rows.nth(2)).toContainText(shorten(addr0));
    await expect(page.locator("[data-address-index]")).toHaveText(["#2", "#1", "#0"]);
    await expect(rows.nth(2)).toContainText(/\$\s?20\.00/);
    await expect(rows.nth(2).locator("[data-stacked-asset]")).toHaveText([
      "ERG",
      "Nautilus NFT",
      "TestToken"
    ]);
    await expect(rows.nth(2).locator("[data-more-assets]")).toHaveCount(0);

    await expect(page.locator("[data-default-badge]")).toHaveCount(1);
    await expect(rows.nth(2).locator("[data-default-badge]")).toBeVisible();
  });

  test("filters addresses", async ({ popup }) => {
    const page = popup.page;
    const rows = addressRows(page);

    await page.getByRole("tab", { name: "Active" }).click();
    await expect(rows).toHaveCount(2);
    // can't derive new addresses while filtering active ones
    await expect(page.locator("[data-new-address]")).toBeDisabled();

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

    await page.locator("[data-new-address]").click();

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

    await setDefaultAddress(page, addressRows(page).nth(1));

    await expect(page.locator("[data-default-badge]")).toHaveCount(1);
    await expect(addressRows(page).nth(1).locator("[data-default-badge]")).toBeVisible();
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

  test("shows one tooltip at a time over the buttons of an address", async ({ popup }) => {
    const page = popup.page;
    const row = addressRows(page).first();
    const tooltip = page.getByRole("tooltip");

    await row.locator("[data-copy-address]").hover();
    await expect(tooltip).toHaveText("Copy");
    await row.locator("[data-address-menu]").hover();
    await expect(tooltip.filter({ hasText: "Options" })).toBeVisible();
    await expect(tooltip).toHaveCount(1);

    await row.locator("[data-address-menu]").click();
    await expect(page.getByRole("menu")).toBeInViewport();
    await expect(tooltip).toHaveCount(0);
  });

  test("copies the default address from the header", async ({ popup }) => {
    const page = popup.page;
    const addr0 = await addressOf(WALLET_A, 0);
    const addr1 = await addressOf(WALLET_A, 1);
    const header = page.locator("[data-header-address]");

    await expect(header).toHaveText(shortenHeader(addr0));

    await expect(header.locator("svg")).toHaveCount(0);
    await header.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Copy");

    await header.click();
    await expect(header.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveText("Copied");
    await expect(popup.walletSwitcher).toHaveAttribute("aria-expanded", "false");

    await page.evaluate(() =>
      document.body.appendChild(document.createElement("textarea")).focus()
    );
    await page.keyboard.press("ControlOrMeta+V");
    await expect(page.locator("body > textarea")).toHaveValue(addr0);

    await setDefaultAddress(page, addressRows(page).nth(1));
    await expect(header).toHaveText(shortenHeader(addr1));
  });

  test("copies the default address from below its QR code", async ({ popup }) => {
    const page = popup.page;
    const copy = page.locator("[data-default-address] [data-copy-address]");

    await copy.click();
    await expect(copy).toHaveAccessibleName("Copied");
    await expect(copy).toHaveAccessibleName("Copy");

    await page.evaluate(() =>
      document.body.appendChild(document.createElement("textarea")).focus()
    );
    await page.keyboard.press("ControlOrMeta+V");
    await expect(page.locator("body > textarea")).toHaveValue(await addressOf(WALLET_A, 0));
  });

  test("shows the QR code and derivation path of each address", async ({ popup }) => {
    const page = popup.page;
    const rows = addressRows(page);
    const dialog = page.getByRole("dialog");
    const qrCodes: string[] = [];

    for (const [row, index] of [
      [0, 2],
      [1, 1]
    ]) {
      const address = await addressOf(WALLET_A, index);
      await rows.nth(row).locator("[data-address-menu]").click();
      await page.locator("[data-show-qr-code]").click();
      await expect(dialog).toContainText("Address details");
      await expect(dialog).toContainText(address);
      await expect(dialog.locator("[data-derivation-path]")).toHaveText(`m/44'/429'/0'/0/${index}`);
      qrCodes.push(await dialog.locator("svg[viewBox]").first().innerHTML());

      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }

    expect(qrCodes[0]).not.toBe(qrCodes[1]);
  });

  test("shows the address details when clicking anywhere on a row", async ({ popup, context }) => {
    const page = popup.page;
    const row = addressRows(page).first();
    const dialog = page.getByRole("dialog");

    // the row's own buttons don't open it
    await row.locator("[data-copy-address]").click();
    await row.locator("[data-address-menu]").click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    const { width, height } = (await row.boundingBox())!;
    await row.click({ position: { x: width / 2, y: height - 4 } });
    const addr2 = await addressOf(WALLET_A, 2);
    await expect(dialog).toContainText(addr2);
    await expect(dialog).toBeFocused();

    await dialog.locator("[data-copy-address]").click();
    await expect(dialog.locator("[data-copy-address]")).toHaveAccessibleName("Copied");

    const explorer = context.waitForEvent("request", (r) =>
      r.url().endsWith(`/addresses/${addr2}`)
    );
    await dialog.locator("[data-open-explorer]").click();
    await explorer;
  });

  test("lists the assets of an address in its details", async ({ chain, popup }) => {
    const page = popup.page;
    const rows = addressRows(page);
    const dialog = page.getByRole("dialog");
    const assets = dialog.locator("[data-address-asset]");

    await rows.nth(0).locator("[data-address]").click();
    await expect(dialog).toBeVisible();
    await expect(assets).toHaveCount(0);
    await dialog.locator("[data-close-details]").click();
    await expect(dialog).toHaveCount(0);

    await rows.nth(2).locator("[data-address]").click();
    await expect(assets).toHaveText([
      /ERG\s*10\s*\$\s?20\.00/,
      /Nautilus NFT\s*1$/,
      /TestToken\s*1,000$/
    ]);

    // follows the balance while open
    chain.fund(await addressOf(WALLET_A, 0), { nanoErgs: 1_000_000_000n });
    await expect(assets.first()).toHaveText(/ERG\s*11\s*\$\s?22\.00/);
  });

  test("hides the balances of addresses", async ({ popup }) => {
    const page = popup.page;
    await popup.navigate("assets");
    await page.locator("#toggle-balances").click();
    await popup.navigate("receive");

    const row = addressRows(page).nth(2);
    await expect(row.locator("[data-hidden-amount]")).toBeVisible();
    await expect(row.locator("[data-stacked-asset]")).toHaveCount(0);

    await row.locator("[data-address]").click();
    const assets = page.getByRole("dialog").locator("[data-address-asset]");
    await expect(assets).toHaveCount(3);
    await expect(assets.locator("[data-hidden-amount]")).toHaveCount(3);
    await expect(assets.first()).not.toContainText("10");
  });

  test("opens an address in the explorer", async ({ popup, context }) => {
    const page = popup.page;
    const addr0 = await addressOf(WALLET_A, 0);

    await addressRows(page).nth(2).locator("[data-address-menu]").click();
    // already the default one, and not on a Ledger
    await expect(page.getByRole("menuitem")).toHaveText(["Show QR code", "Open in explorer"]);

    const explorer = context.waitForEvent("request", (r) =>
      r.url().endsWith(`/addresses/${addr0}`)
    );
    await page.locator("[data-open-explorer]").click();
    await explorer;
  });

  test("offers Ledger wallets to verify addresses", async ({ popup }) => {
    const page = popup.page;
    const dialog = page.getByRole("dialog");

    await page.evaluate(async () => {
      const items = await chrome.storage.local.get<Record<string, object>>(null);
      for (const [key, wallet] of Object.entries(items)) {
        if (!key.startsWith("wallet:")) continue;
        await chrome.storage.local.set({ [key]: { ...wallet, type: "ledger" } });
      }
    });
    await page.reload();
    await popup.navigate("receive");

    await page.locator("[data-verify-default-address]").click();
    await expect(dialog).toContainText("Address verification");
    await expect(dialog).toContainText(await addressOf(WALLET_A, 0));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await addressRows(page).nth(1).locator("[data-address-menu]").click();
    await page.locator("[data-verify-address]").click();
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toContainText("Address verification");
    await expect(dialog).toContainText(await addressOf(WALLET_A, 1));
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

test.describe("receive with blacklisted tokens", () => {
  test.use({ serviceOptions: { blacklist: { nsfw: [], scam: [TEST_TOKEN.tokenId] } } });

  test("hides them from the address list", async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.navigate("receive");

    await expect(addressRows(popup.page).nth(2).locator("[data-stacked-asset]")).toHaveText([
      "ERG",
      "Nautilus NFT"
    ]);
  });
});

test.describe("receive without a fiat rate", () => {
  test.use({ serviceOptions: { failPrices: true } });

  test("shows the value of addresses in ERG", async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.navigate("receive");

    const row = addressRows(popup.page).nth(1);
    await expect(row).toContainText(/Σ\s?2\.50/);
    await row.locator("[data-address]").click();
    await expect(popup.page.locator("[data-address-asset]")).toHaveText([/^\s*ERG\s*2\.5\s*$/]);
  });
});
