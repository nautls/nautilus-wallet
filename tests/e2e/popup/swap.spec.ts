import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import { ErgoAddress } from "@fleet-sdk/core";
import type { Page } from "@playwright/test";
import { addErgoDexPool, addSigmaUsdBoxes, expect, fundWallet, test } from "../fixtures/test";
import { assetIconMap } from "../../../src/mappers/assetIconMap";
import { addressOf, TEST_TOKEN, WALLET_A } from "../fixtures/wallets";

const ERG = 1_000_000_000n;
const { stableCoinId, reserveCoinId } = SIGMA_USD_PARAMETERS.tokens;

async function pickToAsset(page: Page, name: RegExp) {
  await page.getByRole("button", { name: "Select" }).click();
  await page.getByRole("option", { name }).click();
  // the asset popover traps focus until its exit animation finishes
  await expect(page.getByRole("option")).toHaveCount(0);
}

async function signSwap(page: Page) {
  const swap = page.getByRole("button", { name: "Swap" });
  await expect(swap).toBeEnabled();
  await swap.click();

  const drawer = page.getByRole("dialog").filter({ hasText: "Transaction review" });
  await drawer.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
  await drawer.getByRole("button", { name: "Sign" }).click();
}

test.describe("swap", () => {
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    addSigmaUsdBoxes(chain);
    // other tokens are only offered once the names known tokens reserve are loaded
    for (const [tokenId, icon] of assetIconMap) {
      chain.addToken({ tokenId, name: icon.replace(/\.\w+$/, ""), decimals: 0 });
    }
    await popup.importWallet(WALLET_A);
  });

  test("buys SigUSD from the ErgoDEX pool while the bank can't mint it", async ({
    popup,
    chain
  }) => {
    const pool = addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigUSD/);
    const [ergAmount, usdAmount] = await page.getByPlaceholder("0").all();
    await ergAmount.fill("1");
    await expect(usdAmount).not.toHaveValue("");
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");
    await expect(page.locator("[data-swap-price-impact]")).toBeVisible();

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    // the pool box is spent and its successor comes first
    expect(tx.inputs.map((i) => i.boxId)).toContain(pool.boxId);
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    expect(BigInt(tx.outputs[0].value)).toBe(BigInt(pool.value) + ERG);

    const ownTree = ErgoAddress.decode(await addressOf(WALLET_A, 0)).ergoTree;
    const bought = tx.outputs
      .filter((o) => o.ergoTree === ownTree)
      .flatMap((o) => o.assets)
      .find((a) => a.tokenId === stableCoinId);
    expect(BigInt(bought?.amount ?? 0)).toBe(
      BigInt(pool.assets[2].amount) - BigInt(tx.outputs[0].assets[2].amount)
    );
  });

  test("buys an exact amount of SigUSD typed in the receiving field", async ({ popup, chain }) => {
    const pool = addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigUSD/);
    const [ergAmount, usdAmount] = await page.getByPlaceholder("0").all();
    // about 31 ERG at the pool's price, more than the wallet holds
    await usdAmount.fill("5");
    await expect(page.getByRole("alert")).toHaveText(/Amount must be [\d.]+ ERG or less$/);

    await usdAmount.fill("1");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(ergAmount).not.toHaveValue("");
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");
    // the typed amount stays as typed
    await expect(usdAmount).toHaveValue("1");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    const bought = BigInt(pool.assets[2].amount) - BigInt(tx.outputs[0].assets[2].amount);
    expect(bought).toBeGreaterThanOrEqual(100n);
  });

  test("buys SigRSV from the bank when it pays more than a pool", async ({ popup, chain }) => {
    // SigRSV at about five times the bank's price
    addErgoDexPool(chain, { tokenId: reserveCoinId, nanoErgs: 1_000n * ERG, tokens: 1_000_000n });
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigRSV/);
    await page.getByPlaceholder("0").first().fill("1");
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "sigmausd");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(SIGMA_USD_PARAMETERS.contract);
  });

  test("sells SigUSD to the pool when it pays more than the bank", async ({ popup, chain }) => {
    const pool = addErgoDexPool(chain);
    chain.fund(await addressOf(WALLET_A, 0), {
      nanoErgs: 1_000_000n,
      tokens: [{ tokenId: stableCoinId, amount: "500" }]
    });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "ERG" }).first().click();
    await page.getByRole("option", { name: /SigUSD/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    // selling a token buys ERG
    await expect(page.getByRole("button", { name: "ERG" })).toHaveCount(1);

    await page.getByPlaceholder("0").first().fill("5");
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    expect(BigInt(tx.outputs[0].value)).toBeLessThan(BigInt(pool.value));
    expect(tx.outputs[0].assets[2].amount).toBe(String(BigInt(pool.assets[2].amount) + 500n));
  });

  test("offers tokens whose pools hold enough ERG, deepest first", async ({ popup, chain }) => {
    const deep = { tokenId: "de".repeat(32), name: "DeepToken", decimals: 0 };
    chain.addToken(TEST_TOKEN);
    chain.addToken(deep);
    addErgoDexPool(chain, { tokenId: TEST_TOKEN.tokenId, nanoErgs: 999n * ERG, tokens: 100_000n });
    addErgoDexPool(chain, { tokenId: deep.tokenId, nanoErgs: 1_000n * ERG, tokens: 100_000n });
    // a known token needs a deep enough pool too
    const ergold = "e91cbc48016eb390f8f872aa2962772863e2e840708517d1ab85e57451f91bed";
    addErgoDexPool(chain, { tokenId: ergold, nanoErgs: 10n * ERG, tokens: 100_000n });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "Select" }).click();
    await expect(page.getByRole("option", { name: /DeepToken/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /TestToken/ })).toHaveCount(0);
    await expect(page.getByRole("option", { name: /ergold/ })).toHaveCount(0);
    // deepest pool first: the SigmaUSD coins have none here
    await expect(page.getByRole("option").first()).toContainText("DeepToken");
  });

  test("sells a held token through a pool too thin to buy from", async ({ popup, chain }) => {
    // fundWallet gives the wallet 1000.00 TestToken
    const pool = addErgoDexPool(chain, {
      tokenId: TEST_TOKEN.tokenId,
      nanoErgs: 10n * ERG,
      tokens: 100_000n
    });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "Select" }).click();
    await expect(page.getByRole("option", { name: /SigUSD/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /TestToken/ })).toHaveCount(0);
    await page.getByRole("option", { name: /SigUSD/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);

    await page.getByRole("button", { name: "ERG" }).first().click();
    await page.getByRole("option", { name: /TestToken/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);

    await page.getByPlaceholder("0").first().fill("10");
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    expect(tx.outputs[0].assets[2].amount).toBe("101000");
  });

  test("never offers a token named like a known one", async ({ popup, chain }) => {
    const fake = { tokenId: "fa".repeat(32), name: "SigUSD", decimals: 2 };
    chain.addToken(fake);
    addErgoDexPool(chain, { tokenId: fake.tokenId, nanoErgs: 1_000_000n * ERG, tokens: 100n });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "Select" }).click();
    await expect(page.getByRole("option", { name: /SigRSV/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /SigUSD/ })).toHaveCount(1);
    await expect(page.getByRole("option", { name: /SigUSD/ })).toContainText("03faf2c");
  });

  test("tells whether the amount is too small or too large", async ({ popup, chain }) => {
    addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigUSD/);
    const [ergAmount, usdAmount] = await page.getByPlaceholder("0").all();
    // too little ERG to buy a cent from the pool, and the bank can't mint
    await ergAmount.fill("0.000001");
    await expect(page.getByRole("alert")).toHaveText("Enter a larger amount");
    await expect(page.getByRole("button", { name: "Swap" })).toBeDisabled();

    // more SigUSD than the pool holds
    await usdAmount.fill("30000");
    await expect(page.getByRole("alert")).toHaveText("Enter a smaller amount");
    await expect(page.getByRole("button", { name: "Swap" })).toBeDisabled();
  });

  test("sells a token for less ERG than a box can hold", async ({ popup, chain }) => {
    // a TestToken cent is worth 10 nanoERG here
    const pool = addErgoDexPool(chain, {
      tokenId: TEST_TOKEN.tokenId,
      nanoErgs: ERG,
      tokens: 100_000_000n
    });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "ERG" }).first().click();
    await page.getByRole("option", { name: /TestToken/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);

    await page.getByPlaceholder("0").first().fill("1");
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    expect(BigInt(pool.value) - BigInt(tx.outputs[0].value)).toBeLessThan(1_000_000n);
  });

  test("is disabled for read-only wallets", async ({ popup }) => {
    const page = popup.page;
    await page.evaluate(async () => {
      const items = await chrome.storage.local.get<Record<string, object>>(null);
      for (const [key, wallet] of Object.entries(items)) {
        if (!key.startsWith("wallet:")) continue;
        await chrome.storage.local.set({ [key]: { ...wallet, type: "readonly" } });
      }
    });
    await page.reload();

    await expect(popup.navLink("swap")).toHaveAttribute("aria-disabled", "true");
  });
});
