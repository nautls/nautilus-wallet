import type { Locator, Page } from "@playwright/test";
import { ErgoAddress } from "@fleet-sdk/core";
import { expect, fundWallet, test } from "../fixtures/test";
import { addressOf, RECIPIENT_ADDRESS, WALLET_A, WALLET_B, xpubOf } from "../fixtures/wallets";
import { RELAY_URLS } from "../mocks/chain";
import { DAPP_HOST } from "../mocks/services";
import { connectDapp } from "../pages/connector";

/** Clears an IndexedDB table behind the app's back, as third party tools or eviction would. */
function clearDbTable(page: Page, table: string) {
  return page.evaluate(
    (table) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("nautilusDb");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(table, "readwrite");
          tx.objectStore(table).clear();
          tx.oncomplete = () => (db.close(), resolve());
          tx.onerror = () => reject(tx.error);
        };
      }),
    table
  );
}

async function openRelays(page: Page) {
  // a click while the list animates closed doesn't open it again
  await expect(page.locator("[data-slot=popover-content]")).toHaveCount(0);
  await page.locator("#relay-url").click();
}

/**
 * Picks `url` in the relay field, adding it when it isn't listed. A listed relay can only be picked
 * once the list has checked it; `breakRelay` runs after that, so the pick still reaches the field's
 * validation.
 */
async function pickRelay(page: Page, url: string, breakRelay?: () => unknown) {
  await openRelays(page);
  await page.locator("#relay-search").fill(url);
  const listed = page.locator(`[data-relay-url="${url}"]`);
  if (await listed.count()) await expect(listed.locator("[data-slot=skeleton]")).toHaveCount(0);
  await breakRelay?.();
  await page.locator(`#relay-add, [data-relay-url="${url}"]`).first().click();
}

async function savedSettings(page: Page) {
  const { settings } = await page.evaluate(() => chrome.storage.local.get("settings"));
  return JSON.parse(settings as string);
}

/** Counts the rows of an IndexedDB table that belong to `walletId`. */
function countDbRows(page: Page, table: string, walletId: number) {
  return page.evaluate(
    ([table, walletId]) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("nautilusDb");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction(table).objectStore(table).index("walletId").count(walletId);
          req.onsuccess = () => (db.close(), resolve(req.result));
          req.onerror = () => reject(req.error);
        };
      }),
    [table, walletId] as const
  );
}

/** Address rows in the receive screen, newest first. */
function addressRows(page: Page): Locator {
  return page.locator("[data-address-row]");
}

async function resyncWallet(page: Page) {
  await page.getByRole("tab", { name: "Wallet" }).click();
  await page.getByRole("button", { name: "Re-sync", exact: true }).click();
}

test.describe("settings", () => {
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
  });

  test.describe("global", () => {
    test("toggles developer mode", async ({ popup }) => {
      await popup.goto("/settings");
      const devMode = popup.page.locator("#dev-mode");

      await expect(devMode).not.toBeChecked();
      await devMode.click();
      await expect(devMode).toBeChecked();

      await popup.page.reload();
      await expect(devMode).toBeChecked();
    });

    test("keeps settings changed right after onboarding", async ({ popup }) => {
      await popup.importWallet(WALLET_B);
      await popup.goto("/settings");
      const page = popup.page;
      await page.locator("#dev-mode").click();
      await page.getByRole("button", { name: "usd" }).click();
      await page.getByRole("option", { name: "eur" }).click();

      await page.reload();
      await expect(page.locator("#dev-mode")).toBeChecked();
      await expect(page.getByRole("button", { name: "eur" })).toBeVisible();
      // the last opened wallet is kept too, instead of falling back to the first one
      await expect(popup.walletSwitcher).toContainText(WALLET_B.name);
    });

    test("changes the conversion currency", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;

      await page.getByRole("button", { name: "usd" }).click();
      await page.getByRole("option", { name: "eur" }).click();
      await expect(page.getByRole("button", { name: "eur" })).toBeVisible();

      // 12.5 ERG at 1.5 EUR
      await popup.navigate("assets");
      await expect(page.getByRole("heading", { name: /€\s?18\.75/ })).toBeVisible();
    });

    test("changes the color theme", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const html = page.locator("html");

      await expect(page.getByRole("tab", { name: "System" })).toHaveAttribute(
        "data-state",
        "active"
      );
      await expect(html).not.toHaveClass(/dark/);

      await page.getByRole("tab", { name: "Dark" }).click();
      await expect(html).toHaveClass(/dark/);
      await page.reload();
      await expect(html).toHaveClass(/dark/);
      await expect(page.getByRole("tab", { name: "Dark" })).toHaveAttribute("data-state", "active");

      await page.getByRole("tab", { name: "Light" }).click();
      await expect(html).not.toHaveClass(/dark/);

      // "System" follows the OS preference
      await page.getByRole("tab", { name: "System" }).click();
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(html).toHaveClass(/dark/);
      await page.emulateMedia({ colorScheme: "light" });
      await expect(html).not.toHaveClass(/dark/);
    });

    test("changes the display language", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;

      await page.getByRole("button", { name: "System default" }).click();
      await page.getByRole("option", { name: "Deutsch (DE)" }).click();

      await expect(page.getByRole("tab", { name: "Allgemein" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Verbindungen" })).toBeVisible();
      // labels built in script are translated without reloading
      await expect(page.getByRole("tab", { name: "Hell" })).toBeVisible();
      await expect(page.getByRole("tab", { name: "Dunkel" })).toBeVisible();
    });

    test("validates the relay server", async ({ popup, chain }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const [defaultRelay, otherRelay] = RELAY_URLS;

      await expect(page.locator("#relay-url")).toHaveText(defaultRelay);

      chain.network = "testnet";
      await pickRelay(page, otherRelay);
      await expect(
        page.getByText("Server must be on the same network as the wallet")
      ).toBeVisible();

      chain.network = "mainnet";
      await pickRelay(page, defaultRelay, () => (chain.relayVersion = "0.2.9"));
      await expect(
        page.getByText("Enter a relay server running version 0.3.0 or later")
      ).toBeVisible();

      chain.relayVersion = "0.3.0";
      await pickRelay(page, "https://unreachable.test");
      await expect(page.getByText("Enter the URL of a reachable relay server")).toBeVisible();
      await expect.poll(() => savedSettings(page)).toMatchObject({ customRelays: [] });

      await pickRelay(page, otherRelay);
      await expect(page.locator("[data-form-error]")).toHaveCount(0);
      await expect(page.locator("[data-relay-saved]")).toBeVisible();
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: otherRelay });
      await expect(page.locator("[data-relay-saved]")).toHaveCount(0);

      await page.reload();
      await expect(page.locator("#relay-url")).toHaveText(otherRelay);
    });

    test("ignores picks of offline or unsupported relays", async ({ popup, chain }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const [defaultRelay, otherRelay] = RELAY_URLS;
      const item = (url: string) => page.locator(`[data-relay-url="${url}"]`);

      await pickRelay(page, otherRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: otherRelay });

      chain.relayVersion = "0.2.9";
      await openRelays(page);
      await expect(item(defaultRelay)).toContainText("Outdated");
      await item(defaultRelay).click();
      await expect(item(defaultRelay)).toBeVisible();
      await page.locator("#relay-url").click();
      await expect(page.locator("#relay-url")).toHaveText(otherRelay);

      chain.relayVersion = "0.3.0";
      await pickRelay(page, defaultRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: defaultRelay });

      await page.route(`${otherRelay}/v1/status`, (route) => route.abort());
      await openRelays(page);
      await expect(item(otherRelay)).toContainText("Offline");
      await item(otherRelay).click();
      await expect(item(otherRelay)).toBeVisible();
      await page.locator("#relay-url").click();
      await expect(page.locator("#relay-url")).toHaveText(defaultRelay);
      await expect(page.locator("[data-form-error]")).toHaveCount(0);

      // nor while the relay is still being checked
      await page.unroute(`${otherRelay}/v1/status`);
      await page.route(`${otherRelay}/v1/status`, () => {});
      await openRelays(page);
      await expect(item(otherRelay).locator("[data-slot=skeleton]").first()).toBeVisible();
      await item(otherRelay).click();
      await expect(item(otherRelay)).toBeVisible();
      await page.locator("#relay-url").click();
      await expect(page.locator("#relay-url")).toHaveText(defaultRelay);
    });

    test("doesn't mark the relay field invalid while checking it", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const otherRelay = RELAY_URLS[1];

      await page.route(`${otherRelay}/v1/status`, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await route.fallback();
      });
      await pickRelay(page, otherRelay);
      await expect(page.locator("[data-relay-checking]")).toBeVisible();
      await expect(page.locator("#relay-url")).not.toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("[data-relay-saved]")).toBeVisible();
    });

    test("only offers to add http and https URLs", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;

      await page.locator("#relay-url").click();
      await page.locator("#relay-search").fill("not a url");
      await expect(page.locator("#relay-add")).toHaveCount(0);
      await expect(page.getByText("No relay servers found. Enter a URL to add one.")).toBeVisible();

      await page.locator("#relay-search").fill("ftp://relay.test");
      await expect(page.locator("#relay-add")).toHaveCount(0);

      // a listed relay is offered as it is, not added again
      await page.locator("#relay-search").fill(`${RELAY_URLS[0].toUpperCase()}/`);
      await expect(page.locator("#relay-add")).toHaveCount(0);
      await expect(page.locator(`[data-relay-url="${RELAY_URLS[0]}"]`)).toBeVisible();

      await page.locator("#relay-search").fill(RELAY_URLS[1]);
      await expect(page.locator("#relay-add")).toHaveText(`Use ${RELAY_URLS[1]}`);
    });

    test("removes a custom relay with the Delete key", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const [defaultRelay, otherRelay] = RELAY_URLS;
      const item = (url: string) => page.locator(`[data-relay-url="${url}"]`);

      await pickRelay(page, otherRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: otherRelay });
      await pickRelay(page, defaultRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: defaultRelay });

      await openRelays(page);
      const search = page.locator("#relay-search");

      // the relay in use is kept
      await expect(item(defaultRelay)).toHaveAttribute("data-highlighted");
      await search.press("Delete");
      await expect(item(defaultRelay)).toBeVisible();

      // custom relays are listed after the built-in ones
      await search.press("End");
      await expect(item(otherRelay)).toHaveAttribute("data-highlighted");
      await search.press("Delete");
      await expect(item(otherRelay)).toHaveCount(0);
      await expect.poll(() => savedSettings(page)).toMatchObject({ customRelays: [] });
    });

    test("keeps the check mark on the relay in use when a pick fails", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const [defaultRelay, otherRelay] = RELAY_URLS;
      const item = (url: string) => page.locator(`[data-relay-url="${url}"]`);
      const checked = (url: string) => item(url).locator("[data-relay-current]");

      await pickRelay(page, otherRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: otherRelay });
      await pickRelay(page, defaultRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: defaultRelay });

      await pickRelay(page, otherRelay, () =>
        page.route(`${otherRelay}/v1/status`, (route) => route.abort())
      );
      await expect(page.getByText("Enter the URL of a reachable relay server")).toBeVisible();

      await openRelays(page);
      await expect(checked(defaultRelay)).toHaveCount(1);
      await expect(checked(otherRelay)).toHaveCount(0);
      // the failed pick isn't in use, so it can be removed
      await item(otherRelay).locator("[data-remove-relay]").click();
      await expect(item(otherRelay)).toHaveCount(0);
    });

    test("saves a relay that is still starting up, with a warning", async ({ popup, chain }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const [, otherRelay] = RELAY_URLS;

      chain.ready = false;
      await pickRelay(page, otherRelay);
      await expect(page.locator("#relay-starting")).toHaveText(
        "This relay is still starting up, so it may not answer until it's done."
      );
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: otherRelay });

      await page.reload();
      await expect(page.locator("#relay-url")).toHaveText(otherRelay);
    });

    test("picks a relay from the list and remembers custom ones", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const trigger = page.locator("#relay-url");
      const [defaultRelay, otherRelay] = RELAY_URLS;
      const item = (url: string) => page.locator(`[data-relay-url="${url}"]`);

      await trigger.click();
      await expect(item(defaultRelay)).toContainText("v0.3.0");
      await expect(item(otherRelay)).toHaveCount(0);
      await trigger.click();
      await expect(item(defaultRelay)).toHaveCount(0);

      await pickRelay(page, otherRelay);
      await expect
        .poll(() => savedSettings(page))
        .toMatchObject({
          relayUrl: otherRelay,
          customRelays: [otherRelay]
        });
      await page.reload();

      await trigger.click();
      await expect(item(otherRelay)).toContainText("v0.3.0");
      // the relay in use can't be removed
      await expect(item(otherRelay).locator("[data-remove-relay]")).toHaveCount(0);
      await expect(item(defaultRelay).locator("[data-remove-relay]")).toHaveCount(0);

      await item(defaultRelay).click();
      await expect(trigger).toHaveText(defaultRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ relayUrl: defaultRelay });

      await openRelays(page);
      await item(otherRelay).locator("[data-remove-relay]").click();
      await expect(item(otherRelay)).toHaveCount(0);
      // removing doesn't pick the relay
      await expect(trigger).toHaveText(defaultRelay);

      await page.reload();
      await expect(trigger).toHaveText(defaultRelay);
      await trigger.click();
      await expect(item(defaultRelay)).toBeVisible();
      await expect(item(otherRelay)).toHaveCount(0);
    });

    test("labels each listed relay with its status", async ({ popup, chain }) => {
      await popup.goto("/settings");
      const page = popup.page;
      const [defaultRelay, otherRelay] = RELAY_URLS;
      const item = (url: string) => page.locator(`[data-relay-url="${url}"]`);
      const pills = (url: string) => item(url).locator("[data-relay-pill]");

      await pickRelay(page, otherRelay);
      await expect.poll(() => savedSettings(page)).toMatchObject({ customRelays: [otherRelay] });
      await page.reload();

      chain.network = "testnet";
      chain.relayVersion = "0.2.9";
      chain.ready = false;
      await page.route(`${otherRelay}/v1/status`, (route) => route.abort());

      await page.locator("#relay-url").click();
      await expect(pills(defaultRelay)).toHaveText([
        "Wrong network",
        "Outdated",
        "v0.2.9",
        "Starting",
        /ms$/
      ]);
      await expect(pills(otherRelay)).toHaveText(["Offline"]);
    });

    test("validates the explorer and IPFS gateway URLs", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;

      await page.locator("#explorer-url").fill("");
      await expect(page.getByText("Enter an explorer URL")).toBeVisible();

      await page.locator("#ipfs-gateway").fill("");
      await expect(page.getByText("Enter an IPFS gateway URL")).toBeVisible();

      await page.locator("#explorer-url").fill("not a url");
      await expect(page.getByText("Enter a valid URL, like https://example.com")).toBeVisible();

      // visible errors are translated when the display language changes
      await page.getByRole("button", { name: "System default" }).click();
      await page.getByRole("option", { name: "Deutsch (DE)" }).click();
      await expect(
        page.getByText("Gib eine gültige URL ein, z. B. https://example.com")
      ).toBeVisible();
      await expect(page.getByText("Enter a valid URL, like https://example.com")).toHaveCount(0);
    });

    test("toggles token blacklists", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;

      for (const id of ["#nsfw-blacklist", "#scam-blacklist"]) {
        await expect(page.locator(id)).toBeChecked();
        await page.locator(id).click();
        await expect(page.locator(id)).not.toBeChecked();
      }

      await page.reload();
      await expect(page.locator("#nsfw-blacklist")).not.toBeChecked();
      await expect(page.locator("#scam-blacklist")).not.toBeChecked();
    });
  });

  test.describe("wallet", () => {
    test("renames the wallet", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();

      const name = page.locator("#name-input");
      await expect(name).toHaveValue(WALLET_A.name);

      await name.fill("");
      await expect(page.getByText("Enter a wallet name")).toBeVisible();
      await expect(popup.walletSwitcher).toContainText(WALLET_A.name);

      await name.fill("Savings");
      await expect(popup.walletSwitcher).toContainText("Savings");

      await page.reload();
      await expect(popup.walletSwitcher).toContainText("Savings");
    });

    test("exports the extended public key", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();
      await page.getByRole("button", { name: "Export" }).click();

      const drawer = page.getByRole("dialog");
      await expect(drawer).toContainText("Extended public key");
      await expect(drawer.locator(".font-mono")).toContainText(/^0488b21e[0-9a-f]{130}/);

      await drawer.getByRole("button", { name: "Close" }).last().click();
      await expect(drawer).toBeHidden();
    });

    test("opens password drawers without required errors", async ({ popup }) => {
      const page = popup.page;
      const drawer = page.getByRole("dialog");

      await popup.goto("/settings");
      await page.getByRole("tab", { name: "Wallet" }).click();

      // the tab opens its drawer on mousedown; the others reopen after a focused close
      for (const opener of [
        page.getByRole("tab", { name: "Master", exact: true }),
        page.getByRole("button", { name: "Change password" }),
        page.getByRole("button", { name: "Change password" }),
        page.getByRole("button", { name: "Back up" }),
        page.getByRole("button", { name: "Back up" })
      ]) {
        await opener.click();
        await expect(drawer.locator("input").first()).toBeFocused();
        await expect(drawer.locator("[data-form-error]")).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
      }
    });

    test("changes the wallet password", async ({ popup, chain }) => {
      const page = popup.page;
      const newPassword = "new spending password";

      await popup.goto("/settings");
      await page.getByRole("tab", { name: "Wallet" }).click();
      await page.getByRole("button", { name: "Change password" }).click();

      const drawer = page.getByRole("dialog");
      await expect(drawer).toContainText("Change wallet password");

      // validates the new password
      await drawer.locator("#current-password").fill(WALLET_A.password);
      await drawer.locator("#new-password").fill("short");
      await drawer.locator("#confirm-new-password").fill("mismatch");
      await drawer.getByRole("button", { name: "Confirm" }).click();
      await expect(drawer.getByText("Password must be 10 characters or more")).toBeVisible();
      await expect(drawer.getByText("Passwords don't match")).toBeVisible();

      await drawer.locator("#new-password").fill("password1234");
      await drawer.locator("#confirm-new-password").fill("password1234");
      await expect(drawer.locator("[data-password-strength]")).toHaveAttribute(
        "aria-valuetext",
        "Weak"
      );
      await drawer.getByRole("button", { name: "Confirm" }).click();
      await expect(drawer.getByText("Choose a harder password")).toBeVisible();

      // rejects a wrong current password and keeps the drawer open
      await drawer.locator("#current-password").fill("wrong password");
      await drawer.locator("#new-password").fill(newPassword);
      await drawer.locator("#confirm-new-password").fill(newPassword);
      await drawer.getByRole("button", { name: "Confirm" }).click();
      await expect(drawer.getByText(`"${WALLET_A.name}" password is incorrect`)).toBeVisible();
      await expect(drawer).toBeVisible();

      await drawer.locator("#current-password").fill(WALLET_A.password);
      await drawer.getByRole("button", { name: "Confirm" }).click();
      await expect(popup.toast("Wallet password changed")).toBeVisible();
      await expect(drawer).toBeHidden();

      // fields are cleared when reopening
      await page.getByRole("button", { name: "Change password" }).click();
      await expect(drawer.locator("#current-password")).toHaveValue("");
      await drawer.getByRole("button", { name: "Cancel" }).last().click();
      await expect(drawer).toBeHidden();

      // the old password no longer signs transactions, the new one does
      await popup.navigate("send");
      await page.locator("#recipient-0").fill(RECIPIENT_ADDRESS);
      await page.getByPlaceholder("0").first().fill("1");
      await page.getByRole("button", { name: "Send", exact: true }).click();

      const review = page.getByRole("dialog").filter({ hasText: "Transaction review" });
      await review.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
      await review.getByRole("button", { name: "Sign" }).click();
      await expect(review.getByText(`"${WALLET_A.name}" password is incorrect`)).toBeVisible();

      await review.getByRole("textbox", { name: / password$/ }).fill(newPassword);
      await review.getByRole("button", { name: "Sign" }).click();
      await expect(popup.toast("Transaction sent")).toBeVisible();
      expect(chain.submitted).toHaveLength(1);
    });

    test("backs up the recovery phrase", async ({ popup }) => {
      const page = popup.page;

      await popup.goto("/settings");
      await page.getByRole("tab", { name: "Wallet" }).click();
      await page.getByRole("button", { name: "Back up" }).click();

      const drawer = page.getByRole("dialog");
      await expect(drawer).toContainText("Recovery phrase backup");

      // requires the wallet's password, by name
      await expect(
        drawer.getByPlaceholder(`"${WALLET_A.name}" password`, { exact: true })
      ).toBeVisible();
      await drawer.getByRole("button", { name: "Show recovery phrase" }).click();
      await expect(drawer.getByText(`Enter the "${WALLET_A.name}" password`)).toBeVisible();

      // rejects a wrong password and keeps the drawer open
      await drawer.locator("#backup-password").fill("wrong password");
      await drawer.getByRole("button", { name: "Show recovery phrase" }).click();
      await expect(drawer.getByText(`"${WALLET_A.name}" password is incorrect`)).toBeVisible();
      await expect(drawer.locator("#backup-password")).toBeVisible();

      // submits with enter
      await drawer.locator("#backup-password").fill(WALLET_A.password);
      await drawer.locator("#backup-password").press("Enter");
      await expect(drawer).toContainText("Recovery phrase");
      expect(await popup.readMnemonic()).toEqual(WALLET_A.mnemonic.split(" "));

      await drawer.getByRole("button", { name: "Copy" }).click();
      await expect(drawer.getByRole("button", { name: "Copied" })).toBeVisible();

      await drawer.getByRole("button", { name: "I've stored my recovery phrase safely" }).click();
      await expect(drawer).toContainText("Confirm your recovery phrase");
      await expect(drawer.locator("form .grid input")).toHaveCount(3);

      await popup.fillMnemonicGaps(WALLET_A.mnemonic.split(" "));
      await drawer.getByRole("button", { name: "Confirm" }).click();
      await expect(popup.toast("Recovery phrase backed up")).toBeVisible();
      await expect(drawer).toBeHidden();

      // starts over from the password step when reopening
      await page.getByRole("button", { name: "Back up" }).click();
      await expect(drawer.locator("#backup-password")).toHaveValue("");
      await expect(drawer.locator("form .grid")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
    });

    test("rejects a wrong recovery phrase confirmation on backup", async ({ popup }) => {
      const page = popup.page;
      const words = WALLET_A.mnemonic.split(" ");

      await popup.goto("/settings");
      await page.getByRole("tab", { name: "Wallet" }).click();
      await page.getByRole("button", { name: "Back up" }).click();

      const drawer = page.getByRole("dialog");
      await drawer.locator("#backup-password").fill(WALLET_A.password);
      await drawer.getByRole("button", { name: "Show recovery phrase" }).click();
      await drawer.getByRole("button", { name: "I've stored my recovery phrase safely" }).click();

      // fill the gaps with a word that's not in the phrase
      const wrong = ["zoo", "zone", "youth"].find((w) => !words.includes(w))!;
      await popup.fillMnemonicGaps(words.map(() => wrong));
      await drawer.getByRole("button", { name: "Confirm" }).click();

      await expect(
        drawer.getByText("Recovery phrase doesn't match the one shown earlier")
      ).toBeVisible();
      await expect(drawer).toContainText("Confirm your recovery phrase");
    });

    test("hides the wallet password and backup options for read-only wallets", async ({
      popup
    }) => {
      await popup.importReadOnlyWallet(WALLET_B.name, await xpubOf(WALLET_B));
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();

      await expect(page.getByRole("button", { name: "Export" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Change" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Back up" })).toHaveCount(0);
      await expect(page.locator("#optimize-wallet-button")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Re-sync", exact: true })).toBeVisible();
    });

    test.describe("master password", () => {
      const masterPassword = "master password 123";
      const ownPassword = "own wallet password";

      test("moves the wallet to the master password and back", async ({ popup }) => {
        const page = popup.page;
        const drawer = page.getByRole("dialog");
        const masterTab = page.getByRole("tab", { name: "Master", exact: true });
        const ownTab = page.getByRole("tab", { name: "Own", exact: true });

        await popup.goto("/settings");
        await page.getByRole("tab", { name: "Wallet" }).click();
        await expect(ownTab).toHaveAttribute("aria-selected", "true");

        // opened once before the move, so a reopened backup prompt must catch up
        await page.getByRole("button", { name: "Back up" }).click();
        await expect(
          drawer.getByPlaceholder(`"${WALLET_A.name}" password`, { exact: true })
        ).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();

        // cancelling keeps the current choice
        await masterTab.click();
        await expect(drawer).toContainText("Use master password");
        await drawer.getByRole("button", { name: "Cancel" }).last().click();
        await expect(drawer).toBeHidden();
        await expect(ownTab).toHaveAttribute("aria-selected", "true");

        // with no master password yet, it's set up along the way
        await masterTab.click();
        await expect(drawer).toContainText(`Create a master password and move "${WALLET_A.name}"`);
        await drawer.locator("#current-password").fill(WALLET_A.password);
        await drawer.locator("#new-password").fill(masterPassword);
        await drawer.locator("#confirm-new-password").fill(masterPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(popup.toast(`"${WALLET_A.name}" now uses the master password`)).toBeVisible();
        await expect(masterTab).toHaveAttribute("aria-selected", "true");
        await expect(page.getByRole("button", { name: "Change password" })).toHaveCount(0);

        // back to its own password
        await ownTab.click();
        await expect(drawer).toContainText("Use own password");
        await drawer.locator("#current-password").fill("wrong password");
        await drawer.locator("#new-password").fill(ownPassword);
        await drawer.locator("#confirm-new-password").fill(ownPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(drawer.getByText("Master password is incorrect")).toBeVisible();

        await drawer.locator("#current-password").fill(masterPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(popup.toast(`"${WALLET_A.name}" now uses its own password`)).toBeVisible();
        await expect(ownTab).toHaveAttribute("aria-selected", "true");

        // an existing master password is typed, and a wrong one is named
        await masterTab.click();
        await drawer.locator("#current-password").fill(ownPassword);
        await drawer.locator("#master-password").fill("wrong password");
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(drawer.getByText("Master password is incorrect")).toBeVisible();
        await drawer.locator("#current-password").fill("wrong password");
        await drawer.locator("#master-password").fill(masterPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(drawer.getByText(`"${WALLET_A.name}" password is incorrect`)).toBeVisible();

        await drawer.locator("#current-password").fill(ownPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(masterTab).toHaveAttribute("aria-selected", "true");

        // prompts follow the move
        await page.getByRole("button", { name: "Back up" }).click();
        await expect(drawer.getByPlaceholder("Master password", { exact: true })).toBeVisible();
        await drawer.locator("#backup-password").fill(masterPassword);
        await drawer.getByRole("button", { name: "Show recovery phrase" }).click();
        expect(await popup.readMnemonic()).toEqual(WALLET_A.mnemonic.split(" "));
      });

      /** Sets up the master password from Global settings, moving the wallet to it. */
      async function setUpFromSettings(page: Page) {
        await page
          .locator("[data-master-password-settings]")
          .getByRole("button", { name: "Set up" })
          .click();
        await page.locator("#new-password").fill(masterPassword);
        await page.locator("#confirm-new-password").fill(masterPassword);
        await page.getByRole("button", { name: "Choose wallets" }).click();
        await page
          .getByRole("textbox", { name: `"${WALLET_A.name}" password` })
          .fill(WALLET_A.password);
        await page.getByRole("button", { name: "Set up master password" }).click();
      }

      /** Moves the wallet back to its own password, so no wallet uses the master password. */
      async function moveBackToOwn(page: Page, master: string) {
        const drawer = page.getByRole("dialog");
        await page.getByRole("tab", { name: "Wallet" }).click();
        await page.getByRole("tab", { name: "Own", exact: true }).click();
        await drawer.locator("#current-password").fill(master);
        await drawer.locator("#new-password").fill(ownPassword);
        await drawer.locator("#confirm-new-password").fill(ownPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(drawer).toBeHidden();
        await page.getByRole("tab", { name: "Global" }).click();
      }

      test("is set up and changed from global settings", async ({ popup }) => {
        const page = popup.page;
        const drawer = page.getByRole("dialog");
        const card = page.locator("[data-master-password-settings]");

        await popup.goto("/settings");
        await expect(card).toContainText("One password for all your wallets.");
        await card.getByRole("button", { name: "Set up" }).click();
        await page.locator("#new-password").fill("short");
        await page.getByRole("button", { name: "Choose wallets" }).click();
        await expect(page.getByText("Password must be 10 characters or more")).toBeVisible();
        await page.locator("#new-password").fill(masterPassword);
        await page.locator("#confirm-new-password").fill(masterPassword);
        await page.getByRole("button", { name: "Choose wallets" }).click();

        // needs at least one wallet
        const setUp = page.getByRole("button", { name: "Set up master password" });
        const checkbox = page.getByRole("button", { name: WALLET_A.name }).getByRole("checkbox");
        await checkbox.click();
        await expect(setUp).toBeDisabled();
        await checkbox.click();
        await page
          .getByRole("textbox", { name: `"${WALLET_A.name}" password` })
          .fill(WALLET_A.password);
        await setUp.click();
        await expect(popup.toast("Master password set up")).toBeVisible();
        await expect(card).toContainText("Used by 1 of 1 wallet.");
        await expect(card.getByRole("button", { name: "Reset" })).toHaveCount(0);

        const newMaster = "new master password 456";
        await card.getByRole("button", { name: "Change", exact: true }).click();
        await drawer.locator("#current-password").fill("wrong password");
        await drawer.locator("#new-password").fill(newMaster);
        await drawer.locator("#confirm-new-password").fill(newMaster);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(drawer.getByText("Master password is incorrect")).toBeVisible();
        await drawer.locator("#current-password").fill(masterPassword);
        await drawer.getByRole("button", { name: "Confirm" }).click();
        await expect(popup.toast("Master password changed")).toBeVisible();

        // the wallet now opens with the new master password
        await moveBackToOwn(page, newMaster);
        await expect(card).toContainText("Not used by any wallet.");
      });

      test("is reset once no wallet uses it", async ({ popup }) => {
        const page = popup.page;
        const drawer = page.getByRole("dialog");
        const card = page.locator("[data-master-password-settings]");

        await popup.goto("/settings");
        await setUpFromSettings(page);
        await expect(card).toContainText("Used by 1 of 1 wallet.");
        await moveBackToOwn(page, masterPassword);
        await expect(card).toContainText("Not used by any wallet.");

        await card.getByRole("button", { name: "Reset" }).click();
        await expect(drawer).toContainText("Reset master password?");
        await drawer.getByRole("button", { name: "Reset" }).click();
        await expect(popup.toast("Master password reset")).toBeVisible();

        // goes on to set up a new one
        await expect(page.getByRole("button", { name: "Choose wallets" })).toBeVisible();
        await page.goBack();
        await expect(card).toContainText("One password for all your wallets.");
        await expect(card.getByRole("button", { name: "Set up" })).toBeVisible();
      });
    });

    test.describe("wallet optimizer", () => {
      test.beforeEach(async ({ popup }) => {
        await popup.goto("/settings");
        await popup.page.getByRole("tab", { name: "Wallet" }).click();
        await popup.page.locator("#optimize-wallet-button").click();
      });

      test("shows wallet health metrics", async ({ popup }) => {
        const page = popup.page;
        await expect(page).toHaveURL(/#\/settings\/optimize$/);

        await expect(page.getByText("UTxO count")).toBeVisible();
        await expect(page.getByText("Oldest UTxO")).toBeVisible();
        await expect(page.getByText("Healthy", { exact: true })).toBeVisible();
      });

      test("goes back to the wallet settings", async ({ popup }) => {
        const page = popup.page;
        await page.locator("[data-back-link]").click();

        await expect(page).toHaveURL(/#\/settings\?tab=wallet-settings$/);
        await expect(page.getByRole("tab", { name: "Wallet" })).toHaveAttribute(
          "data-state",
          "active"
        );
      });

      test("consolidates UTxOs into a single box", async ({ popup, chain }) => {
        const page = popup.page;
        await page.getByRole("button", { name: "Optimize", exact: true }).click();

        const drawer = page.getByRole("dialog").filter({ hasText: "Transaction review" });
        await expect(drawer.getByText("Sending to your address").first()).toBeVisible();
        await drawer.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
        await drawer.getByRole("button", { name: "Sign" }).click();
        await expect(popup.toast("Transaction sent")).toBeVisible();

        const [tx] = chain.submitted;
        const ownTree = ErgoAddress.decode(await addressOf(WALLET_A, 0)).ergoTree;
        expect(tx.inputs).toHaveLength(2);
        // a single change box holding every asset, plus the fee box
        expect(tx.outputs).toHaveLength(2);
        const own = tx.outputs.filter((o) => o.ergoTree === ownTree);
        expect(own).toHaveLength(1);
        expect(own[0].assets).toHaveLength(2);
      });
    });

    test.describe("re-sync", () => {
      test("rebuilds lost wallet data from the blockchain", async ({ popup }) => {
        const page = popup.page;
        const tokens = page.getByRole("tabpanel").locator("[data-token-list] > *");
        await expect(tokens).toHaveCount(2);

        // balances are lost and not restored by the regular sync, as the wallet was just synced
        await clearDbTable(page, "assets");
        await page.reload();
        await expect(tokens).toHaveCount(1);
        await expect(page.getByRole("heading", { name: /^\$\s?0(\.0+)?$/ })).toBeVisible();

        await popup.menu("Settings");
        await resyncWallet(page);
        await expect(popup.toast("Wallet re-synced")).toBeVisible();

        await popup.navigate("assets");
        await expect(page.getByRole("heading", { name: /\$\s?25\.00/ })).toBeVisible();
        await expect(tokens).toHaveCount(2);
        await expect(tokens.nth(1)).toContainText("TestToken");

        // persisted
        await page.reload();
        await expect(page.getByRole("heading", { name: /\$\s?25\.00/ })).toBeVisible();
      });

      test("picks up funds received meanwhile", async ({ popup, chain }) => {
        const page = popup.page;
        // the regular sync skips it, as the wallet was just synced
        chain.fund(await addressOf(WALLET_A, 2), { nanoErgs: 1_000_000_000n });

        await popup.goto("/settings");
        await resyncWallet(page);
        await expect(popup.toast("Wallet re-synced")).toBeVisible();

        // 13.5 ERG at 2 USD
        await popup.navigate("assets");
        await expect(page.getByRole("heading", { name: /\$\s?27\.00/ })).toBeVisible();

        // the next unused address is derived
        await popup.navigate("receive");
        await expect(addressRows(page)).toHaveCount(4);
      });

      test("keeps derived addresses and the default address", async ({ popup }) => {
        const page = popup.page;
        const rows = addressRows(page);

        await popup.navigate("receive");
        await expect(rows).toHaveCount(3);
        await page.locator("[data-new-address]").click();
        await expect(rows).toHaveCount(4);
        await rows.nth(0).locator("[data-address-menu]").click();
        await page.locator("[data-set-default]").click();
        await expect(rows.nth(0).locator("[data-default-badge]")).toBeVisible();

        await popup.menu("Settings");
        await resyncWallet(page);
        await expect(popup.toast("Wallet re-synced")).toBeVisible();

        await popup.navigate("receive");
        await expect(rows).toHaveCount(4);
        await expect(rows.nth(0).locator("[data-default-badge]")).toBeVisible();
        await expect(page.getByText(await addressOf(WALLET_A, 3), { exact: true })).toBeVisible();
      });

      test("keeps dApp connections", async ({ popup, context, dapp }) => {
        const page = popup.page;
        await connectDapp(context, dapp, WALLET_A.name);

        await popup.goto("/settings");
        await resyncWallet(page);
        await expect(popup.toast("Wallet re-synced")).toBeVisible();

        await page.getByRole("tab", { name: "Connections" }).click();
        await expect(page.getByText(DAPP_HOST)).toBeVisible();
      });

      test("only re-syncs the opened wallet", async ({ popup }) => {
        const page = popup.page;
        await popup.importWallet(WALLET_B); // wallet #2
        const bobAddresses = await countDbRows(page, "addresses", 2);
        expect(bobAddresses).toBeGreaterThan(0);

        await popup.switchWallet(WALLET_A.name);
        await popup.goto("/settings");
        await resyncWallet(page);
        await expect(popup.toast("Wallet re-synced")).toBeVisible();

        expect(await countDbRows(page, "addresses", 1)).toBe(3);
        expect(await countDbRows(page, "addresses", 2)).toBe(bobAddresses);
      });

      test("reports a failure and can be retried", async ({ popup, context }) => {
        const page = popup.page;
        const balances = `${RELAY_URLS[0]}/v1/addresses/*/balance`;
        await context.route(balances, (route) => route.abort());

        await popup.goto("/settings");
        await resyncWallet(page);
        await expect(popup.toast("Failed to re-sync the wallet")).toBeVisible({ timeout: 30_000 });
        const button = page.getByRole("button", { name: "Re-sync", exact: true });
        await expect(button).toBeEnabled();

        await context.unroute(balances);
        await button.click();
        await expect(popup.toast("Wallet re-synced")).toBeVisible();

        await popup.navigate("assets");
        await expect(page.getByRole("heading", { name: /\$\s?25\.00/ })).toBeVisible();
      });
    });

    test("removes the only wallet", async ({ popup, chain }) => {
      const address = await addressOf(WALLET_A, 0);
      await expect.poll(() => chain.follows(address)).toBe(true);
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();

      await page.getByRole("button", { name: "Remove" }).click();
      const drawer = page.getByRole("dialog");
      await expect(drawer).toContainText("Are you absolutely sure?");
      await drawer.getByLabel(`To confirm, type "${WALLET_A.name}" below.`).fill(WALLET_A.name);
      await drawer.getByRole("button", { name: "Remove" }).last().click();

      await expect(page).toHaveURL(/#\/add$/);
      await expect(page.getByText("Welcome to Nautilus Wallet")).toBeVisible();
      await expect.poll(() => chain.follows(address)).toBe(false);
    });

    test("removes a wallet and switches to the remaining one", async ({ popup }) => {
      await popup.importWallet(WALLET_B);
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();

      await page.getByRole("button", { name: "Remove" }).click();
      const drawer = page.getByRole("dialog");
      await drawer.getByLabel(`To confirm, type "${WALLET_B.name}" below.`).fill(WALLET_B.name);
      await drawer.getByRole("button", { name: "Remove" }).last().click();

      await popup.expectWalletLoaded(WALLET_A.name);
      await popup.openWalletSwitcher();
      await expect(page.getByRole("option", { name: /Bob/ })).toHaveCount(0);
    });

    test("requires typing the wallet name to confirm removal", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();

      await page.getByRole("button", { name: "Remove" }).click();
      const drawer = page.getByRole("dialog");
      const input = drawer.getByLabel(`To confirm, type "${WALLET_A.name}" below.`);
      const remove = drawer.getByRole("button", { name: "Remove" }).last();
      await expect(remove).toBeDisabled();

      await input.fill(`${WALLET_A.name}x`);
      await expect(remove).toBeDisabled();

      await input.fill(WALLET_A.name);
      await expect(remove).toBeEnabled();
    });

    test("can cancel wallet removal", async ({ popup }) => {
      await popup.goto("/settings");
      const page = popup.page;
      await page.getByRole("tab", { name: "Wallet" }).click();

      await page.getByRole("button", { name: "Remove" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).last().click();

      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(popup.walletSwitcher).toContainText(WALLET_A.name);
    });
  });

  test("shows an empty connections list", async ({ popup }) => {
    await popup.goto("/settings");
    await popup.page.getByRole("tab", { name: "Connections" }).click();

    await expect(popup.page.getByText("You have no connected apps yet.")).toBeVisible();
  });
});
