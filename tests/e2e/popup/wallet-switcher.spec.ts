import { expect, fundWallet, test } from "../fixtures/test";
import { WALLET_A, WALLET_B } from "../fixtures/wallets";
import { Popup } from "../pages/popup";

test.describe("wallet switcher", () => {
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.importWallet(WALLET_B);
  });

  test("lists wallets and switches between them", async ({ popup }) => {
    const page = popup.page;
    await expect(popup.walletSwitcher).toContainText(WALLET_B.name);
    await expect(page.getByText("12.5", { exact: true })).toHaveCount(0);

    await popup.openWalletSwitcher();
    await expect(page.getByRole("option", { name: /Alice/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /Bob/ })).toBeVisible();
    await page.getByRole("option", { name: /Alice/ }).click();

    await popup.expectWalletLoaded(WALLET_A.name);
    await expect(page.getByText("12.5", { exact: true })).toBeVisible();

    // the last opened wallet is restored on the next session
    await page.reload();
    await expect(popup.walletSwitcher).toContainText(WALLET_A.name);
  });

  test("returns to the assets screen after switching", async ({ popup }) => {
    await popup.navigate("receive");
    await popup.switchWallet(WALLET_A.name);

    await expect(popup.page).toHaveURL(/#\/$/);
  });

  test("searches wallets by name", async ({ popup }) => {
    const page = popup.page;
    await popup.openWalletSwitcher();

    const search = page.getByPlaceholder("Search");
    await search.fill("ali");
    await expect(page.getByRole("option", { name: /Alice/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /Bob/ })).toHaveCount(0);

    await search.fill("nobody");
    await expect(page.getByText("No wallets found.")).toBeVisible();
  });

  test("adds a wallet", async ({ popup }) => {
    await popup.menu("Add wallet");
    await expect(popup.page).toHaveURL(/#\/add$/);
  });
});

test("shows wallets added in another window", async ({ context, extensionId, popup }) => {
  await popup.importWallet(WALLET_A);
  const other = new Popup(await context.newPage(), extensionId);
  await other.goto();
  await other.expectWalletLoaded(WALLET_A.name);

  await popup.importWallet(WALLET_B);

  await other.openWalletSwitcher();
  await expect(other.page.getByRole("option", { name: /Bob/ })).toBeVisible();
});

test("applies changes made in another window to the open wallet", async ({
  context,
  extensionId,
  popup
}) => {
  await popup.importWallet(WALLET_A);
  const other = new Popup(await context.newPage(), extensionId);
  await other.goto();
  await other.expectWalletLoaded(WALLET_A.name);

  for (const p of [popup, other]) {
    await p.menu("Settings");
    await p.page.getByRole("tab", { name: "Wallet" }).click();
  }

  await popup.page.locator("#name-input").fill("Renamed");
  await expect(other.page.locator("#name-input")).toHaveValue("Renamed");

  // a setting changed in the other window doesn't bring the old name back
  await other.navigate("receive");
  await other.page.getByRole("tab", { name: "Unused" }).click();
  await expect(popup.page.locator("#name-input")).toHaveValue("Renamed");
  await popup.navigate("receive");
  await expect(popup.page.getByRole("tab", { name: "Unused" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await other.page.getByRole("tab", { name: "All" }).click();
  await expect(popup.page.getByRole("tab", { name: "All" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(popup.walletSwitcher).toContainText("Renamed");
});
