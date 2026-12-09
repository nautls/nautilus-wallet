import { ErgoAddress } from "@fleet-sdk/core";
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, fundWallet, test } from "../fixtures/test";
import { addressOf, RECIPIENT_ADDRESS, WALLET_A } from "../fixtures/wallets";
import type { Popup } from "../pages/popup";

const SUFFIX_ORIGIN = "https://names.test";
const PREFIX_ORIGIN = "https://dollar.test";

type Claims = { prefixes: string[] } | { suffixes: string[] };
type Answer = { status?: number; json: unknown };

/** Serves a name service at `origin`; its claims and answers can change during the test. */
async function mockService(context: BrowserContext, origin: string, name: string, claims: Claims) {
  const service = {
    claims,
    network: "mainnet",
    answers: {} as Record<string, Answer>,
    requested: [] as string[],
    manifestReads: 0,
    down: false,
    /** Holds answers back until it settles. */
    hold: Promise.resolve()
  };

  await context.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url());
    await service.hold;
    if (service.down) return route.fulfill({ status: 503, json: {} });
    if (url.pathname === "/.well-known/enrs") {
      service.manifestReads++;
      const { claims: resolution, network } = service;
      return route.fulfill({
        json: { versions: [1], network, name, capabilities: { resolution } }
      });
    }

    const asked = url.searchParams.get("name") ?? "";
    service.requested.push(asked);
    return route.fulfill(
      service.answers[asked] ?? { status: 404, json: { error: { code: "not_registered" } } }
    );
  });

  return service;
}

async function enterServiceUrl(page: Page, url: string) {
  await page.locator("#add-name-service").click();
  await page.locator("#name-service-url").fill(url);
  await page.locator("#name-service-continue").click();
}

async function enableService(popup: Popup, origin: string) {
  const { page } = popup;
  await popup.goto("/settings");
  await enterServiceUrl(page, origin);
  await page.locator("#name-service-acknowledge").click();
  await page.locator("#name-service-enable").click();
  await expect(page.locator(`[data-name-service="${origin}"]`)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Both elements' positions in the same frame, as they may be moving with an opening drawer. */
async function measure(a: Locator, b: Locator) {
  return a.evaluate(
    (a, b) => [a, b!].map((x) => x.getBoundingClientRect().toJSON() as DOMRect),
    await b.elementHandle()
  );
}

/** Opens the warning of a resolved name and checks that the address can still be read. */
async function expectWarningOffAddress(info: Locator, shown: Locator) {
  const page = info.page();
  await info.getByRole("button", { name: "Unverified third-party result" }).hover();
  await expect(page.getByRole("tooltip")).toContainText(
    "Nautilus doesn't check third-party results"
  );

  const [tooltip, address] = await measure(page.locator("[data-slot=tooltip-content]"), shown);
  expect(tooltip.bottom <= address.top || tooltip.top >= address.bottom).toBe(true);

  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
}

function reviewDrawer(page: Page) {
  return page.getByRole("dialog").filter({ hasText: "Transaction review" });
}

test.describe("name services", () => {
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
  });

  test("enables a service only once its warning is acknowledged", async ({ popup, context }) => {
    const { page } = popup;
    await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    await popup.goto("/settings");
    await expect(page.locator("[data-name-service]")).toHaveCount(0);

    await enterServiceUrl(page, SUFFIX_ORIGIN);
    const preview = page.locator("#name-service-preview");
    await expect(preview).toContainText("Test Names");
    await expect(preview.locator("[data-third-party]")).toHaveText("Third party");
    await expect(preview).toContainText(SUFFIX_ORIGIN);
    await expect(preview).toContainText(".erg");
    await expect(page.locator("#name-service-warning li")).toHaveCount(4);

    const enable = page.locator("#name-service-enable");
    await expect(page.locator("#name-service-acknowledge")).toHaveAttribute(
      "aria-checked",
      "false"
    );
    await expect(enable).toBeDisabled();
    await page.locator("#name-service-acknowledge").click();
    await enable.click();

    const listed = page.locator(`[data-name-service="${SUFFIX_ORIGIN}"]`);
    await expect(listed.locator("[data-third-party]")).toHaveText("Third party");
    await expect(listed).toContainText(SUFFIX_ORIGIN);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await listed.scrollIntoViewIfNeeded();

    await page.reload();
    await expect(listed).toBeVisible();
    await listed.locator("[data-disable-name-service]").click();
    await expect(listed).toHaveCount(0);
  });

  test("refuses services it can't enable", async ({ popup, context }) => {
    const { page } = popup;
    await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    const other = await mockService(context, PREFIX_ORIGIN, "Other", { suffixes: [".x.erg"] });
    await enableService(popup, SUFFIX_ORIGIN);

    await enterServiceUrl(page, "http://names.test");
    const error = page.getByRole("dialog").locator("[data-form-error]");
    await expect(error).toHaveText("Enter a URL that starts with https://");

    const retry = async (url: string) => {
      await page.locator("#name-service-url").fill(url);
      await page.locator("#name-service-continue").click();
    };
    await retry(PREFIX_ORIGIN);
    await expect(error).toHaveText("Disable Test Names first, as it claims the same names");

    other.network = "testnet";
    await retry(`${PREFIX_ORIGIN}/`);
    await expect(error).toHaveText("Service must be on the same network as the wallet");

    // the same URL can be tried again
    other.network = "mainnet";
    other.claims = { suffixes: [".x"] };
    await page.locator("#name-service-continue").click();
    await expect(page.locator("#name-service-preview")).toContainText(".x");
  });

  test("sends to a name and shows where its address came from", async ({
    popup,
    context,
    chain
  }) => {
    const { page } = popup;
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    service.answers["NEMO.ERG"] = { json: { name: "nemo.erg", address: RECIPIENT_ADDRESS } };
    await enableService(popup, SUFFIX_ORIGIN);
    await popup.navigate("send");

    await page.locator("#recipient-0").pressSequentially("NEMO.ERG");
    expect(service.requested).toEqual([]);
    await page.getByPlaceholder("0").first().fill("1.5");

    const expectDisclosure = async (info: Locator, address: Locator) => {
      await expect(info).toContainText('You entered "NEMO.ERG", resolved as "nemo.erg"');
      await expect(address).toContainText(RECIPIENT_ADDRESS);
      const [above, below] = await measure(address, info.getByText("You entered"));
      expect(above.top).toBeLessThan(below.top);
      await expectWarningOffAddress(info, address);
    };
    const recipient = page.locator('[data-recipient="0"]');
    await expectDisclosure(
      recipient.locator("[data-name-resolution]"),
      recipient.locator("[data-resolved-address]")
    );
    const serviceName = recipient.getByRole("button", { name: "Resolved by Test Names" });
    await expect(serviceName).toHaveText("Test Names");
    await serviceName.hover();
    await expect(page.getByRole("tooltip")).toContainText("Resolved by Test Names");
    await page.mouse.move(0, 0);

    await page.getByRole("button", { name: "Send", exact: true }).click();
    const drawer = reviewDrawer(page);
    const output = drawer
      .locator("[data-output]")
      .filter({ has: page.locator("[data-output-names]") });
    await expect(output.locator("[data-output-names]")).toHaveText("Sending to nemo.ergTest Names");
    await output.getByRole("button", { name: "Resolved by Test Names" }).hover();
    await expect(page.getByRole("tooltip")).toContainText("Resolved by Test Names");
    await page.mouse.move(0, 0);
    await expectDisclosure(output, output.locator("[data-output-address]"));

    await drawer.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
    await drawer.getByRole("button", { name: "Sign" }).click();
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const tree = ErgoAddress.decode(RECIPIENT_ADDRESS).ergoTree;
    expect(chain.submitted[0].outputs.find((o) => o.ergoTree === tree)?.value.toString()).toBe(
      "1500000000"
    );
    expect(service.requested).toEqual(["NEMO.ERG"]);
  });

  test("shows the names of external recipients on review", async ({ popup, context }) => {
    const { page } = popup;
    const own = await addressOf(WALLET_A, 0);
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    service.answers["me.erg"] = { json: { name: "me.erg", address: own } };
    service.answers["bob.erg"] = { json: { name: "bob.erg", address: RECIPIENT_ADDRESS } };
    await enableService(popup, SUFFIX_ORIGIN);
    await popup.navigate("send");

    await page.locator("#recipient-0").fill("me.erg");
    await page.getByPlaceholder("0").first().fill("1");
    await page.locator("#add-recipient").click();
    await page.locator("#recipient-1").fill("bob.erg");
    await page.locator('[data-recipient="1"]').getByPlaceholder("0").fill("1");
    await expect(page.locator('[data-recipient="0"] [data-resolved-address]')).toContainText(own);
    // the field already shows the name
    await expect(page.locator('[data-recipient="0"] [data-name-resolution]')).not.toContainText(
      "me.erg"
    );
    await page.getByRole("button", { name: "Send", exact: true }).click();

    const outputs = reviewDrawer(page).locator("[data-output]");
    const bob = outputs.filter({ hasText: "bob.erg" });
    await expect(bob).toContainText(RECIPIENT_ADDRESS);
    await expect(bob.locator("[data-output-names]")).toContainText("Sending to bob.erg");
    await expect(outputs.locator("[data-output-names]")).toHaveCount(1);
    await expect(outputs.locator("[data-unverified-name]")).toHaveCount(1);
    // the payment to an own address is shown by its index, not by name
    await expect(reviewDrawer(page).getByText("Moving to your address")).toBeVisible();
    await expect(reviewDrawer(page)).not.toContainText("me.erg");
    await expectWarningOffAddress(bob, bob.locator("[data-output-address]"));

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await bob.getByRole("button", { name: "Copy" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(RECIPIENT_ADDRESS);
  });

  test("resolves a name on Enter without submitting the form", async ({ popup, context }) => {
    const { page } = popup;
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    service.answers["bob.erg"] = { json: { name: "bob.erg", address: RECIPIENT_ADDRESS } };
    await enableService(popup, SUFFIX_ORIGIN);
    await popup.navigate("send");

    const field = page.locator("#recipient-0");
    let answer = () => {};
    service.hold = new Promise((resolve) => (answer = resolve));
    await field.fill("bob.erg");
    await field.press("Enter");
    const loader = page.locator("[data-resolving-name]");
    await expect(loader).toBeVisible();
    answer();
    await expect(loader).toHaveCount(0);
    await expect(page.locator("[data-resolved-address]")).toContainText(RECIPIENT_ADDRESS);
    await expect(page.locator("[data-form-error]")).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });

    // with the address in view, Enter submits as usual
    await field.press("Enter");
    await expect(page.locator("[data-form-error]")).toHaveText("Enter an amount");
    expect(service.requested).toEqual(["bob.erg"]);
  });

  test("keeps the form in place while a name resolves on blur", async ({ popup, context }) => {
    const { page } = popup;
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    await enableService(popup, SUFFIX_ORIGIN);
    await popup.navigate("send");

    let answer = () => {};
    service.hold = new Promise((resolve) => (answer = resolve));
    await page.locator("#recipient-0").fill("bob.erg");
    await page.locator("#add-recipient").click();
    await expect(page.locator("[data-resolving-name]")).toBeVisible();
    await expect(page.locator("#recipient-1")).toBeFocused();
    answer();
  });

  test("holds the recipient while sending waits for its name", async ({ popup, context }) => {
    const { page } = popup;
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    service.answers["bob.erg"] = { json: { name: "bob.erg", address: RECIPIENT_ADDRESS } };
    await enableService(popup, SUFFIX_ORIGIN);
    await popup.navigate("send");

    let answer = () => {};
    service.hold = new Promise((resolve) => (answer = resolve));
    const field = page.locator("#recipient-0");
    await page.getByPlaceholder("0").first().fill("1");
    await field.fill("bob.erg");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(field).not.toBeEditable();

    answer();
    await expect(
      reviewDrawer(page).locator("[data-output-recipient] [data-output-address]")
    ).toHaveText(RECIPIENT_ADDRESS);
    await expect(field).toBeEditable();
  });

  test("ignores the late answer of an older request", async ({ popup, context }) => {
    const { page } = popup;
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    service.answers["bob.erg"] = { json: { name: "bob.erg", address: RECIPIENT_ADDRESS } };
    await enableService(popup, SUFFIX_ORIGIN);
    await popup.navigate("send");

    const field = page.locator("#recipient-0");
    const commit = async (name: string) => {
      await field.fill(name);
      await field.press("Enter");
    };
    let answer = () => {};
    service.hold = new Promise((resolve) => (answer = resolve));
    const held = page.waitForRequest(/name=bob\.erg$/);
    await commit("bob.erg");
    await held;

    service.hold = Promise.resolve();
    await commit("rob.erg");
    await expect(page.locator("[data-form-error]")).toHaveText("Enter a registered name");
    await commit("bob.erg");
    const address = page.locator("[data-resolved-address]");
    await expect(address).toContainText(RECIPIENT_ADDRESS);

    service.answers["bob.erg"] = { status: 503, json: { error: { code: "unavailable" } } };
    const late = page.waitForResponse((response) => response.status() === 503);
    answer();
    await (await late).finished();
    await page.waitForTimeout(200); // for the page to handle an answer that must change nothing
    await expect(address).toContainText(RECIPIENT_ADDRESS);
    await expect(page.locator("[data-form-error]")).toHaveCount(0);
  });

  test("doesn't send to names that don't resolve", async ({ popup, context }) => {
    const { page } = popup;
    const suffix = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    const prefix = await mockService(context, PREFIX_ORIGIN, "Dollar", { prefixes: ["$"] });
    await enableService(popup, SUFFIX_ORIGIN);
    await enableService(popup, PREFIX_ORIGIN);
    await popup.navigate("send");

    const error = page.locator('[data-recipient="0"] [data-form-error]').first();
    const send = async (name: string) => {
      await page.locator("#recipient-0").fill(name);
      await page.getByRole("button", { name: "Send", exact: true }).click();
    };
    await page.getByPlaceholder("0").first().fill("1");

    await send("$bob.erg");
    await expect(error).toHaveText("Enter a name that only one of your name services claims");
    expect([...suffix.requested, ...prefix.requested]).toEqual([]);

    await send("nobody.erg");
    await expect(error).toHaveText("Enter a registered name");

    await send("bob.unknown");
    await expect(error).toHaveText("Enter a valid Ergo address");

    await send(RECIPIENT_ADDRESS);
    await expect(reviewDrawer(page)).toBeVisible();
    await expect(reviewDrawer(page).locator("[data-output-names]")).toHaveCount(0);
    expect(suffix.requested.every((name) => name === "nobody.erg")).toBe(true);
    expect(prefix.requested).toEqual([]);
  });

  test("uses a service as acknowledged until its update is", async ({ popup, context }) => {
    const { page } = popup;
    const service = await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    service.answers["bob.erg"] = { json: { name: "bob.erg", address: RECIPIENT_ADDRESS } };
    await enableService(popup, SUFFIX_ORIGIN);

    const listed = page.locator(`[data-name-service="${SUFFIX_ORIGIN}"]`);
    const checkUpdate = listed.locator("[data-update-name-service]");
    await checkUpdate.click();
    await expect(popup.toast("Test Names is up to date")).toBeVisible();

    // an update can't open over a service being added
    let answer = () => {};
    service.hold = new Promise((resolve) => (answer = resolve));
    await checkUpdate.click();
    await expect(page.locator("#add-name-service")).toBeDisabled();
    answer();
    await expect(page.locator("#add-name-service")).toBeEnabled();

    service.claims = { suffixes: [".erg", ".new"] };
    const manifestReads = service.manifestReads;
    await popup.navigate("send");
    const field = page.locator("#recipient-0");
    await field.fill("bob.new");
    await field.blur();
    await expect(page.locator("[data-form-error]").first()).toHaveText(
      "Enter a valid Ergo address"
    );
    await field.fill("bob.erg");
    await field.blur();
    await expect(page.locator("[data-resolved-address]")).toContainText(RECIPIENT_ADDRESS);
    expect(service.requested).toEqual(["bob.erg"]);
    expect(service.manifestReads).toBe(manifestReads);

    await popup.goto("/settings");
    await checkUpdate.click();
    await expect(page.locator("#name-service-current")).not.toContainText(".new");
    await expect(page.locator("#name-service-preview")).toContainText(".erg, .new");
    const confirm = page.locator("#name-service-enable");
    await expect(confirm).toBeDisabled();

    await page.locator("#name-service-cancel").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(listed).not.toContainText(".new");

    await checkUpdate.click();
    await expect(confirm).toBeDisabled();
    await page.locator("#name-service-acknowledge").click();
    await confirm.click();
    await expect(listed).toContainText(".erg, .new");
  });

  test("disables a service whose update can't be used", async ({ popup, context }) => {
    const { page } = popup;
    await mockService(context, SUFFIX_ORIGIN, "Test Names", { suffixes: [".erg"] });
    const changing = await mockService(context, PREFIX_ORIGIN, "Changing", { suffixes: [".x"] });
    await enableService(popup, SUFFIX_ORIGIN);
    await enableService(popup, PREFIX_ORIGIN);
    const listed = page.locator(`[data-name-service="${PREFIX_ORIGIN}"]`);

    changing.down = true;
    await listed.locator("[data-update-name-service]").click();
    await expect(popup.toast("Failed to update Changing")).toBeVisible();
    await expect(listed).toBeVisible();

    changing.down = false;
    changing.claims = { suffixes: [".x", ".erg"] };
    await listed.locator("[data-update-name-service]").click();
    await expect(popup.toast("Changing was disabled")).toBeVisible();
    await expect(listed).toHaveCount(0);
    await expect(page.locator("[data-name-service]")).toHaveCount(1);
  });
});
