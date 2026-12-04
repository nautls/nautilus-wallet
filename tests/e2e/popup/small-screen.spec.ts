import { expect, test } from "../fixtures/test";
import { WALLET_A } from "../fixtures/wallets";

// about what's left of a phone screen with the keyboard open
const SMALL_SCREEN = { width: 360, height: 400 };

test.describe("small screens", () => {
  test("keeps the action button of the create flow in view", async ({ popup }) => {
    await popup.page.setViewportSize(SMALL_SCREEN);
    await popup.goto("/add/new");

    const footer = popup.page.locator("[data-slot=action-footer]");
    await expect(footer.getByRole("button")).toBeInViewport({ ratio: 1 });
  });

  test("scrolls to the end of the settings", async ({ popup }) => {
    await popup.importWallet(WALLET_A);
    await popup.page.setViewportSize(SMALL_SCREEN);
    await popup.goto("/settings");

    const lastCard = popup.page
      .locator("[role=tabpanel][data-state=active] [data-slot=card]")
      .last();
    await expect(lastCard).toBeVisible();
    await popup.page.mouse.move(180, 300);
    await popup.page.mouse.wheel(0, 10_000);

    await expect
      .poll(async () => {
        const box = await lastCard.boundingBox();
        return box ? box.y + box.height : Infinity;
      })
      .toBeLessThanOrEqual(SMALL_SCREEN.height);
  });
});
