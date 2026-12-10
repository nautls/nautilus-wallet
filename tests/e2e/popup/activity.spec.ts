import type { Page } from "@playwright/test";
import { expect, fundWallet, test } from "../fixtures/test";
import { addressOf, RECIPIENT_ADDRESS, TEST_TOKEN, WALLET_A, WALLET_B } from "../fixtures/wallets";

/** Opens a listed tx's details, and returns their drawer. */
async function openDetails(page: Page, txId: string) {
  await page.locator(`[data-tx-id="${txId}"] [data-open-tx]`).click();
  const details = page.locator("[data-tx-details]");
  await expect(details.locator(`[data-tx-full-id="${txId}"]`)).toBeVisible();
  return details;
}

test.describe("activity", () => {
  test("lists confirmed transactions", async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.navigate("activity");

    const page = popup.page;
    const rows = page.locator("[data-tx-id]");
    await expect(rows).toHaveCount(2);
    await expect(page.locator('[data-confirmations="11"]')).toHaveCount(2);
    await expect(rows.filter({ hasText: "2.5" })).toContainText("Received");

    // the row leads with one asset, and the details list them all
    const several = rows.filter({ has: page.locator("[data-stacked-asset]") });
    await expect(several.locator("[data-stacked-asset]")).toHaveCount(2);
    const details = await openDetails(page, (await several.getAttribute("data-tx-id"))!);
    await expect(details.locator("[data-tx-asset]")).toHaveCount(3);
    await expect(details.getByText("TestToken")).toBeVisible();
    await expect(details.getByText("1,000", { exact: true })).toBeVisible();
    await expect(details.getByText("10", { exact: true })).toBeVisible();
    await expect(details.getByText("11 confirmations")).toBeVisible();
    // the sender paid it
    await expect(details.locator("[data-tx-fee]")).toHaveCount(0);
    await expect(details.locator("[data-cancel-tx]")).toHaveCount(0);

    await details.locator("[data-close-details]").click();
    await expect(details).toHaveCount(0);
  });

  test.describe("with blacklisted tokens", () => {
    test.use({ serviceOptions: { blacklist: { nsfw: [], scam: [TEST_TOKEN.tokenId] } } });

    test("flags the transactions that delivered them", async ({ chain, popup }) => {
      await fundWallet(chain, WALLET_A);
      await popup.importWallet(WALLET_A);
      await popup.navigate("activity");

      const page = popup.page;
      const rows = page.locator("[data-tx-id]");
      const flagged = rows.filter({ has: page.locator('[data-token-flag="scam"]') });
      await expect(flagged).toHaveCount(1);
      await expect(rows.filter({ hasText: "2.5" }).locator("[data-token-flag]")).toHaveCount(0);

      const details = await openDetails(page, (await flagged.getAttribute("data-tx-id"))!);
      const flag = details.locator('[data-tx-asset] [data-token-flag="scam"]');
      await expect(flag).toHaveCount(1);
      await flag.focus();
      await expect(page.getByRole("tooltip")).toHaveText("Flagged as scam");
    });
  });

  test("shows an empty state", async ({ popup }) => {
    await popup.importWallet(WALLET_B);
    await popup.navigate("activity");

    await expect(popup.page.getByText("You have no transaction history yet.")).toBeVisible();
  });

  test("shows pending transactions and allows canceling them", async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    const page = popup.page;

    // send a transaction
    await popup.navigate("send");
    await page.locator("#recipient-0").fill(RECIPIENT_ADDRESS);
    await page.getByPlaceholder("0").first().fill("1");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
    await page.getByRole("button", { name: "Sign" }).click();
    const sentToast = popup.toast("Transaction sent");
    await expect(sentToast).toBeVisible();
    const [sent] = chain.submitted;

    // the toast leads to the tx's details in activity
    await sentToast.locator("[data-view-activity]").click();
    const details = page.locator("[data-tx-details]");
    await expect(details.locator(`[data-tx-full-id="${sent.id}"]`)).toBeVisible();
    await expect(details.getByRole("heading", { name: "Sending" })).toBeVisible();
    const row = page.locator(`[data-tx-id="${sent.id}"]`);
    await expect(row).toContainText("Unconfirmed");
    await expect(row).toContainText("Sending");

    // replace-by-fee cancellation
    await expect(details.locator("[data-tx-fee]")).toHaveText("0.0011 ERG");
    await details.getByRole("button", { name: "Cancel transaction" }).click();
    await expect(details).toHaveCount(0);
    const drawer = page.getByRole("dialog").filter({ hasText: "Cancel transaction" });
    await expect(drawer.getByText("Moving to your address").first()).toBeVisible();
    await expect(drawer.locator("[data-address-index]").first()).toHaveText("#0");
    const own = drawer.locator("[data-output-recipient]").first();
    await expect(own.locator("[data-output-address]")).toHaveAttribute("data-truncated");
    await own.getByRole("button", { name: "Address details" }).click();
    await expect(own.locator("[data-output-address]")).toHaveText(await addressOf(WALLET_A, 0));
    await expect(own.locator("[data-script-hash]")).toHaveCount(0);
    await drawer.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
    await drawer.getByRole("button", { name: "Sign" }).click();
    await expect(popup.toast("Transaction sent")).toBeVisible();

    expect(chain.submitted).toHaveLength(2);
    const [, cancel] = chain.submitted;
    const sentInputs = sent.inputs.map((i) => i.boxId);
    // double spends the original inputs, paying a higher fee and sending nothing out
    expect(cancel.inputs.map((i) => i.boxId)).toEqual(expect.arrayContaining(sentInputs));
    expect(cancel.outputs.some((o) => o.ergoTree === sent.outputs[0].ergoTree)).toBe(false);
  });

  test("lists a tx paying several own addresses once, with its amounts summed", async ({
    chain,
    popup
  }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.navigate("activity");
    const page = popup.page;
    const rows = page.locator("[data-tx-id]");
    await expect(rows).toHaveCount(2);

    const tx = chain.receivePending([
      [await addressOf(WALLET_A, 0), { nanoErgs: 1_000_000_000n }],
      [await addressOf(WALLET_A, 1), { nanoErgs: 2_000_000_000n }]
    ]);

    // shown as the history follows the addresses, without leaving the page
    const card = page.locator(`[data-tx-id="${tx.transactionId}"]`);
    await expect(card).toHaveCount(1);
    await expect(card.getByText("Unconfirmed")).toBeVisible();
    await expect(card.getByText("3", { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(3);
    const details = await openDetails(page, tx.transactionId);
    await expect(details.locator("[data-cancel-tx]")).toHaveCount(0);
  });

  test("pages through several addresses' histories in order", async ({ chain, popup }) => {
    const top = chain.height;
    // 30 txs on the first address, past the relay's 25 per page, and 3 on the second among them
    const first = await addressOf(WALLET_A, 0);
    for (let i = 1; i <= 30; i++) {
      chain.fund(first, { nanoErgs: 1_000_000_000n, creationHeight: top - 2 * i });
    }
    const second = await addressOf(WALLET_A, 1);
    for (const i of [5, 27, 29]) {
      chain.fund(second, { nanoErgs: 1_000_000_000n, creationHeight: top - 2 * i - 1 });
    }

    await popup.importWallet(WALLET_A);
    await popup.navigate("activity");
    const page = popup.page;
    const cards = page.locator("[data-tx-id]");
    const more = page.locator("#history-more");

    // the first address's first page reaches 50 blocks back: the second's two older txs wait
    await expect(more).toBeVisible();
    await expect(cards).toHaveCount(25);

    await more.click();
    await expect(more).toBeHidden();
    await expect(cards).toHaveCount(33);

    const confirmations = await cards
      .locator("[data-confirmations]")
      .evaluateAll((els) => els.map((x) => Number(x.getAttribute("data-confirmations"))));
    const expected = [
      ...Array.from({ length: 30 }, (_, i) => 2 * (i + 1) + 1),
      ...[5, 27, 29].map((i) => 2 * i + 2)
    ].sort((a, b) => a - b);
    expect(confirmations).toEqual(expected);
  });

  test("warns that canceling a tx also cancels the txs spending its outputs", async ({
    chain,
    popup
  }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    const page = popup.page;

    // 12.5 ERG in all: the second send needs the first's change
    for (const amount of ["1", "11"]) {
      await popup.navigate("send");
      await page.locator("#recipient-0").fill(RECIPIENT_ADDRESS);
      await page.getByPlaceholder("0").first().fill(amount);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      const password = page.getByRole("textbox", { name: / password$/ });
      const sign = page.getByRole("button", { name: "Sign" });
      await expect(password.or(sign).first()).toBeVisible();
      if (await password.isVisible()) await password.fill(WALLET_A.password);
      await sign.click();
      await expect(popup.toast("Transaction sent").last()).toBeVisible();
    }
    const [first, second] = chain.submitted;
    expect(second.inputs.some((i) => first.outputs.some((o) => o.boxId === i.boxId))).toBe(true);

    await popup.navigate("activity");
    const drawer = page.getByRole("dialog").filter({ hasText: "Cancel transaction" });

    // the dependent tx sits right above the one it spends from
    await expect(page.locator("[data-tx-id]").nth(0)).toHaveAttribute("data-tx-id", second.id);
    await expect(page.locator("[data-tx-id]").nth(1)).toHaveAttribute("data-tx-id", first.id);

    const details = await openDetails(page, first.id);
    await details.getByRole("button", { name: "Cancel transaction" }).click();
    await expect(details).toHaveCount(0);
    await expect(drawer.locator("#tx-sign-notice")).toContainText(
      `Sends the funds of ${first.id.slice(0, 7)}`
    );
    await expect(drawer.locator("#tx-sign-warning")).toContainText(
      `This also cancels ${second.id.slice(0, 7)}`
    );
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();

    await openDetails(page, second.id);
    await details.getByRole("button", { name: "Cancel transaction", exact: true }).click();
    await expect(details).toHaveCount(0);
    await expect(drawer.getByText("Network fee")).toBeVisible();
    await expect(drawer.locator("#tx-sign-notice")).toContainText(
      `Sends the funds of ${second.id.slice(0, 7)}`
    );
    await expect(drawer.locator("#tx-sign-warning")).toHaveCount(0);
  });

  test("lets a tx spending a wallet's box be canceled though it pays the wallet back more", async ({
    chain,
    popup
  }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    const page = popup.page;
    await popup.navigate("activity");
    await expect(page.locator("[data-tx-id]")).toHaveCount(2);

    // spends the second address's 2.5 ERG and pays the first 3 ERG: the wallet gains 0.5
    const [spent] = chain.boxesOf(await addressOf(WALLET_A, 1));
    const tx = chain.receivePending(
      [
        [await addressOf(WALLET_A, 0), { nanoErgs: 3_000_000_000n }],
        [RECIPIENT_ADDRESS, { nanoErgs: 1_000_000_000n }]
      ],
      [spent]
    );

    const card = page.locator(`[data-tx-id="${tx.transactionId}"]`);
    await expect(card.getByText("0.5", { exact: true })).toBeVisible();
    const details = await openDetails(page, tx.transactionId);
    await details.locator("[data-cancel-tx]").click();
    await expect(details).toHaveCount(0);
    const drawer = page.getByRole("dialog").filter({ hasText: "Cancel transaction" });
    await drawer.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
    await drawer.getByRole("button", { name: "Sign" }).click();
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [cancel] = chain.submitted;
    const inputs = cancel.inputs.map((i) => i.boxId);
    expect(inputs).toContain(spent.boxId);
    expect(inputs).not.toContain(tx.inputs[0].box.boxId);
  });

  test("reads again a history whose refresh failed", async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    const page = popup.page;
    await popup.navigate("activity");
    const cards = page.locator("[data-tx-id]");
    await expect(cards).toHaveCount(2);

    // both histories are read to their end, so only reading the first page again recovers
    chain.historyError = "internal_error";
    const tx = chain.receivePending([[await addressOf(WALLET_A, 0), { nanoErgs: 1_000_000_000n }]]);
    await expect(page.getByText("Some transactions couldn't be loaded.")).toBeVisible();

    chain.historyError = undefined;
    await page.locator("#history-retry").click();
    await expect(page.locator(`[data-tx-id="${tx.transactionId}"]`)).toBeVisible();
    await expect(page.getByText("Some transactions couldn't be loaded.")).toBeHidden();
    await expect(cards).toHaveCount(3);
  });
});
