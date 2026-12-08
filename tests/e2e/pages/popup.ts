import { expect, type Locator, type Page } from "@playwright/test";
import type { TestWallet } from "../fixtures/wallets";
import { toast } from "./common";

export type NavItem = "assets" | "history" | "receive" | "send" | "swap";

const NAV_PATHS: Record<NavItem, string> = {
  assets: "#/",
  history: "#/history",
  receive: "#/receive",
  send: "#/send",
  swap: "#/swap"
};

/**
 * Page object for the extension popup (`src/extension/popup/index.html`).
 */
export class Popup {
  constructor(
    readonly page: Page,
    readonly extensionId: string
  ) {}

  get baseUrl() {
    return `chrome-extension://${this.extensionId}/src/extension/popup/index.html`;
  }

  /**
   * Opens a popup route. Wallet onboarding routes get `redirect=false` so the app doesn't
   * bounce back to the add wallet index when there are no wallets yet.
   */
  async goto(route = "/") {
    const query = route.startsWith("/add/") ? "?redirect=false" : "";
    await this.page.goto(`${this.baseUrl}#${route}${query}`);
  }

  /** Wallet switcher trigger in the header. */
  get walletSwitcher(): Locator {
    return this.page.locator("[role=combobox][aria-expanded]").first();
  }

  /** Opens the wallet switcher by its name row, since the address below it is a copy button. */
  async openWalletSwitcher() {
    await this.walletSwitcher.click({ position: { x: 80, y: 12 } });
    // reka-ui loads popover content lazily, and until it mounts, the page behind it stays in
    // the accessibility tree: a role query can match the assets screen's buttons instead
    await expect(this.page.locator("[data-slot=popover-content]")).toBeVisible();
  }

  /** Home and activity are header links; send, swap and receive are buttons on the home screen. */
  navLink(item: NavItem): Locator {
    if (item === "send" || item === "swap" || item === "receive") {
      return this.page.locator(`#home-${item}`);
    }
    return this.page.locator(`a[data-nav="${NAV_PATHS[item].slice(1)}"]`);
  }

  async navigate(item: NavItem) {
    if (item === "send" || item === "swap" || item === "receive") {
      await this.navLink("assets").click();
    }
    await this.navLink(item).click();
    await expect(this.page).toHaveURL(new RegExp(`${escape(NAV_PATHS[item])}$`));
  }

  /** Opens the app menu, the "…" button in the header. */
  async openAppMenu() {
    await this.page.locator("[data-app-menu]").click();
    await expect(this.page.getByRole("menu")).toBeVisible();
  }

  /** Hides or shows balances from the app menu. */
  async toggleBalances() {
    await this.openAppMenu();
    await this.page.locator("#toggle-balances").click();
    await expect(this.page.getByRole("menu")).toBeHidden();
  }

  /** Selects an entry of the app menu, or "Add wallet" from the wallet switcher. */
  async menu(entry: "Add wallet" | "Settings" | "About Nautilus") {
    if (entry === "Add wallet") {
      await this.openWalletSwitcher();
      await this.page.getByRole("option", { name: entry }).click();
      return;
    }

    await this.openAppMenu();
    await this.page.getByRole("menuitem", { name: entry }).click();
  }

  async switchWallet(name: string) {
    await this.openWalletSwitcher();
    await this.page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
    await expect(this.walletSwitcher).toContainText(name);
  }

  /** Waits for the assets screen of the given wallet to be loaded and synced. */
  async expectWalletLoaded(name: string) {
    await expect(this.page).toHaveURL(/#\/$/);
    await expect(this.walletSwitcher).toContainText(name);
  }

  /**
   * Fills the wallet information and password of the create/import flows. The wallet
   * gets its own password unless `master` is set. A new password has its own step, which
   * this moves to; an existing master password is typed on the first step instead.
   */
  async fillWalletInfo(
    name: string,
    password?: string,
    confirm = password,
    { master = false } = {}
  ) {
    await this.page.locator("#wallet-name").fill(name);
    if (password === undefined) return;

    await this.setUseMasterPassword(master);
    const toPasswordStep = this.page.getByRole("button", {
      name: /^Create (master|wallet) password$/
    });
    if (await toPasswordStep.count()) {
      await toPasswordStep.click();
      await this.fillNewPassword(password, confirm);
    } else {
      // an existing master password is typed on the first step
      await this.page.locator("#password").fill(password);
    }
  }

  /** Fills the password step of the create/import flows. */
  async fillNewPassword(password: string, confirm = password) {
    await this.page.locator("#password").fill(password);
    await this.page.locator("#confirm-password").fill(confirm);
  }

  async setUseMasterPassword(on: boolean) {
    await this.setSwitch("#use-master-password", on);
  }

  /** Turns the switch matching `selector` on or off, if it isn't already. */
  async setSwitch(selector: string, on: boolean) {
    const toggle = this.page.locator(selector);
    await expect(toggle).toBeEnabled();
    if ((await toggle.getAttribute("aria-checked")) !== String(on)) await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", String(on));
  }

  /** Dispatches a clipboard paste event over the current form. */
  async paste(text: string) {
    await this.page
      .locator("form")
      .first()
      .evaluate((form, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text", text);
        form.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })
        );
      }, text);
  }

  async importWallet(wallet: TestWallet, { master = false } = {}) {
    await this.goto("/add/import");
    await this.fillWalletInfo(wallet.name, wallet.password, wallet.password, { master });
    await this.page.getByRole("button", { name: "Insert a recovery phrase" }).click();
    // an existing master password is checked before moving on
    await expect(this.page.getByRole("heading", { name: "Wallet secret" })).toBeVisible();
    await this.paste(wallet.mnemonic);
    await this.page.getByRole("button", { name: "Import", exact: true }).click();
    await this.expectWalletLoaded(wallet.name);
  }

  async importReadOnlyWallet(name: string, xpub: string) {
    await this.goto("/add/import");
    await this.fillWalletInfo(name);
    await this.selectWalletType("Read-only");
    await this.page.getByRole("button", { name: "Insert a public key" }).click();
    await this.page.locator("#xpk").fill(xpub);
    await this.page.getByRole("button", { name: "Import", exact: true }).click();
    await this.expectWalletLoaded(name);
  }

  async selectWalletType(type: "Standard" | "Read-only") {
    await this.selectOption("#wallet-type", type);
  }

  async setUnlockTimeout(label: string) {
    await this.goto("/settings");
    await this.selectOption("#unlock-session", label);
  }

  /** Picks the option labelled `name` in the select matching `selector`. */
  async selectOption(selector: string, name: string) {
    const trigger = this.page.locator(selector);
    await trigger.click();
    await this.page.getByRole("option", { name, exact: true }).click();
    await expect(trigger).toHaveText(name);
  }

  /** Reads the words rendered by the non-editable mnemonic grid. */
  async readMnemonic(): Promise<string[]> {
    const cells = this.page.locator("form .grid.grid-cols-3 > div");
    await expect(cells.first()).toBeVisible();
    return cells.evaluateAll((els) =>
      els.map((el) => el.querySelectorAll("span")[1]?.textContent?.trim() ?? "")
    );
  }

  /** Fills editable cells of a mnemonic grid using its word combobox inputs. */
  async fillMnemonicGaps(words: string[]) {
    const cells = this.page.locator("form .grid.grid-cols-3 > div");
    const count = await cells.count();
    for (let i = 0; i < count; i++) {
      const input = cells.nth(i).locator("input");
      if ((await input.count()) === 0) continue;

      await input.click();
      await input.pressSequentially(words[i]);
      await expect(this.page.getByRole("option", { name: words[i], exact: true })).toBeVisible();
      await input.press("Enter");
      // the suggestions list traps focus until its exit animation finishes
      await expect(this.page.getByRole("option")).toHaveCount(0);
      await expect(input).toHaveValue(words[i]);
    }
  }

  /** Password input of the transaction signing form, labelled after the password it wants. */
  get passwordInput(): Locator {
    return this.page.getByRole("textbox", { name: / password$/ });
  }

  toast(title: string | RegExp): Locator {
    return toast(this.page, title);
  }
}

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
