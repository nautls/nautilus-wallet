import { expect, test } from "../fixtures/test";
import { WALLET_A } from "../fixtures/wallets";
import type { Popup } from "../pages/popup";

function item(popup: Popup, name: string) {
  return popup.page.getByRole("menuitem", { name });
}

test.describe("app menu", () => {
  test.beforeEach(async ({ popup }) => {
    await popup.importWallet(WALLET_A);
  });

  test("navigates to settings and about", async ({ popup }) => {
    await popup.menu("Settings");
    await expect(popup.page).toHaveURL(/#\/settings$/);

    await popup.menu("About Nautilus");
    await expect(popup.page).toHaveURL(/#\/about$/);
  });

  test("names its actions by what they do", async ({ popup }) => {
    await popup.openAppMenu();
    // icon-only, so named by their tooltip
    await item(popup, "Hide amounts").hover();
    await expect(popup.page.getByRole("tooltip", { name: "Hide amounts" })).toBeVisible();
    await item(popup, "Hide amounts").click();
    await popup.openAppMenu();
    await expect(item(popup, "Show amounts")).toBeVisible();

    await item(popup, "Switch to dark mode").click();
    await popup.openAppMenu();
    await expect(item(popup, "Switch to light mode")).toBeVisible();
    // opened as a tab rather than the browser's popup
    await expect(item(popup, "Open in popup")).toBeVisible();
  });

  test("toggles from auto to the opposite of a light system", async ({ popup }) => {
    await popup.openAppMenu();
    await item(popup, "Switch to dark mode").click();
    await expect(popup.page.locator("html")).toHaveClass(/dark/);
  });

  test("toggles from auto to the opposite of a dark system", async ({ popup }) => {
    const page = popup.page;
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/dark/);

    await popup.openAppMenu();
    await item(popup, "Switch to light mode").click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
  });

  test("follows system changes while in auto mode", async ({ popup }) => {
    await popup.openAppMenu();
    await expect(item(popup, "Switch to dark mode")).toBeVisible();

    await popup.page.emulateMedia({ colorScheme: "dark" });
    await expect(item(popup, "Switch to light mode")).toBeVisible();
  });

  test("only toggles between light and dark", async ({ popup }) => {
    const html = popup.page.locator("html");

    for (const dark of [true, false, true]) {
      await popup.openAppMenu();
      await item(popup, dark ? "Switch to dark mode" : "Switch to light mode").click();
      if (dark) await expect(html).toHaveClass(/dark/);
      else await expect(html).not.toHaveClass(/dark/);
    }
  });
});
