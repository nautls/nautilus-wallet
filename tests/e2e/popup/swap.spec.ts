import { SIGMA_USD_PARAMETERS } from "@fleet-sdk/ageusd-plugin";
import { ErgoAddress } from "@fleet-sdk/core";
import type { Page } from "@playwright/test";
import { parse } from "@fleet-sdk/serializer";
import {
  addErgoDexPool,
  addHodlErgBank,
  addLithosPool,
  addSigmaUsdBoxes,
  expect,
  fundWallet,
  test,
  updateOracle
} from "../fixtures/test";
import { assetIconMap } from "../../../src/mappers/assetIconMap";
import { addressOf, TEST_TOKEN, WALLET_A } from "../fixtures/wallets";
import type { MockBox } from "../mocks/chain";

const ERG = 1_000_000_000n;
/** The swap screen's default network fee. */
const NETWORK_FEE = 2_200_000n;
const SERVICE_FEE_ADDRESS = "9g2FAxryPZ98qH6W5E3qyVYj2kyqgUE7HjfA1CdBT25FJWewpav";
const { stableCoinId, reserveCoinId } = SIGMA_USD_PARAMETERS.tokens;

async function pickToAsset(page: Page, name: RegExp) {
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("option", { name }).click();
  // the asset popover traps focus until its exit animation finishes
  await expect(page.getByRole("option")).toHaveCount(0);
}

/** Opens the fee breakdown, which starts closed. */
async function openDetails(page: Page) {
  const fees = page.locator("[data-swap-fees]");
  if ((await fees.getAttribute("aria-expanded")) !== "true") await fees.click();
}

/** Opens what the route tells about itself, behind its name. */
async function openRouteDetails(page: Page) {
  await page.locator("[data-swap-route]").click();
  await expect(page.locator("[data-swap-route-details]")).toBeVisible();
}

async function closeRouteDetails(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-swap-route-details]")).toHaveCount(0);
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
  let oracle: MockBox;
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    ({ oracle } = addSigmaUsdBoxes(chain));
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
    // the rate, route and total fee show without opening the fee breakdown
    await expect(page.locator("[data-swap-rate]")).toHaveText(/^\s*1 ERG = [\d.]+ SigUSD\s*$/);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");
    await expect(page.locator("[data-swap-total-fee]")).toHaveText(/^\s*[\d.]+ ERG\s*$/);
    await expect(page.locator("[data-swap-fee]")).toHaveCount(0);
    await expect(page.locator("[data-swap-route]")).toHaveText("via ErgoDEX");
    await expect(page.locator("[data-swap-price-impact]")).toHaveCount(0);
    await openRouteDetails(page);
    // 1 ERG barely moves a pool of 156,000 ERG
    await expect(page.locator("[data-swap-price-impact]")).toHaveText("< 0.01%");
    await expect(page.locator("[data-swap-reserve-ratio]")).toHaveCount(0);
    await closeRouteDetails(page);
    await openDetails(page);
    // every fee is itemized in ERG
    await expect(page.locator("[data-swap-fee=pool]")).toContainText(/0\.5%.*0\.004944099 ERG/);
    await expect(page.locator("[data-swap-fee=service]")).toContainText(/0\.9%.*0\.0089802 ERG/);

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    // the pool box is spent and its successor comes first
    expect(tx.inputs.map((i) => i.boxId)).toContain(pool.boxId);
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    // the 1 ERG pays the network fee, then 0.9% of the rest goes to the service fee
    const net = ERG - NETWORK_FEE;
    expect(BigInt(tx.outputs[0].value)).toBe(BigInt(pool.value) + net - (net * 9n) / 1000n);
    const feeTree = ErgoAddress.decode(SERVICE_FEE_ADDRESS).ergoTree;
    expect(tx.outputs.find((o) => o.ergoTree === feeTree)?.value).toBe(String((net * 9n) / 1000n));

    const ownTree = ErgoAddress.decode(await addressOf(WALLET_A, 0)).ergoTree;
    const bought = tx.outputs
      .filter((o) => o.ergoTree === ownTree)
      .flatMap((o) => o.assets)
      .find((a) => a.tokenId === stableCoinId);
    expect(BigInt(bought?.amount ?? 0)).toBe(
      BigInt(pool.assets[2].amount) - BigInt(tx.outputs[0].assets[2].amount)
    );
  });

  test("buys LIT from the Lithos pool", async ({ popup, chain }) => {
    const pool = addLithosPool(chain);
    const lit = pool.assets[1].tokenId;
    chain.addToken({ tokenId: lit, name: "LIT", decimals: 9 });
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /LIT/);
    const [ergAmount, litAmount] = await page.getByPlaceholder("0").all();
    await ergAmount.fill("1");
    await expect(litAmount).not.toHaveValue("");
    await openDetails(page);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "lithos");
    await expect(page.locator("[data-swap-route]")).toHaveText("via LithosDex");
    // 0.15% to the providers, then 0.15% of the rest left in the pool, shown as one
    await expect(page.locator("[data-swap-fee=pool]")).toContainText("0.3%");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    // the contract takes its swap path from a context var on the pool, which must come first
    expect(tx.inputs[0].boxId).toBe(pool.boxId);
    expect(tx.inputs[0].spendingProof?.extension).toEqual({ 0: "0200" });
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);

    // the 1 ERG pays the network fee and the service fee; the providers' share of the rest is
    // owed to the vault
    const net = ERG - NETWORK_FEE;
    const poolIn = net - (net * 9n) / 1000n;
    expect(BigInt(tx.outputs[0].value)).toBe(BigInt(pool.value) + poolIn);
    const pending = parse<bigint[]>(tx.outputs[0].additionalRegisters.R6 as string);
    expect(pending).toEqual([(poolIn * 15n) / 10_000n, 0n]);

    const ownTree = ErgoAddress.decode(await addressOf(WALLET_A, 0)).ergoTree;
    const bought = tx.outputs
      .filter((o) => o.ergoTree === ownTree)
      .flatMap((o) => o.assets)
      .find((a) => a.tokenId === lit);
    expect(BigInt(bought?.amount ?? 0)).toBe(
      BigInt(pool.assets[1].amount) - BigInt(tx.outputs[0].assets[1].amount)
    );
  });

  test("mints hodlERG from its bank, with no fee but the service fee", async ({ popup, chain }) => {
    const bank = addHodlErgBank(chain);
    chain.addToken({ tokenId: bank.assets[1].tokenId, name: "hodlERG3", decimals: 9 });
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /hodlERG3/);
    await page.getByPlaceholder("0").first().fill("1");
    await openDetails(page);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "hodlerg");
    await expect(page.locator("[data-swap-route]")).toHaveText("via hodlERG");
    await expect(page.locator("[data-swap-fee]")).toHaveCount(1);
    await expect(page.locator("[data-swap-fee=service]")).toContainText("0.22%");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.inputs[0].boxId).toBe(bank.boxId);
    expect(tx.outputs[0].ergoTree).toBe(bank.ergoTree);
    const net = ERG - NETWORK_FEE;
    expect(BigInt(tx.outputs[0].value)).toBe(BigInt(bank.value) + net - (net * 22n) / 10_000n);
  });

  test("burns hodlERG at its bank, paying the creator fee third", async ({ popup, chain }) => {
    const bank = addHodlErgBank(chain);
    const hodlErg = bank.assets[1].tokenId;
    chain.addToken({ tokenId: hodlErg, name: "hodlERG3", decimals: 9 });
    chain.fund(await addressOf(WALLET_A, 0), {
      nanoErgs: 1_000_000n,
      tokens: [{ tokenId: hodlErg, amount: (10n * ERG).toString() }]
    });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "ERG" }).first().click();
    await page.getByRole("option", { name: /hodlERG3/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    await page.getByPlaceholder("0").first().fill("10");
    await openDetails(page);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "hodlerg");
    await expect(page.locator("[data-swap-fee=protocol]")).toContainText("3%");
    await expect(page.locator("[data-swap-fee=creator]")).toContainText("0.3%");
    await expect(page.locator("[data-swap-fee=service]")).toContainText("0.22%");

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(bank.ergoTree);
    expect(BigInt(tx.outputs[0].assets[1].amount)).toBe(BigInt(bank.assets[1].amount) + 10n * ERG);
    const ownTree = ErgoAddress.decode(await addressOf(WALLET_A, 0)).ergoTree;
    expect(tx.outputs[1].ergoTree).toBe(ownTree);
    // the bank checks the developers' box by the hash of the fee contract's tree
    expect(tx.outputs[2].ergoTree).toMatch(/^101705000400/);
  });

  test("buys an exact amount of SigUSD typed in the receiving field", async ({ popup, chain }) => {
    const pool = addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigUSD/);
    const [ergAmount, usdAmount] = await page.getByPlaceholder("0").all();
    // about 31 ERG at the pool's price, more than the wallet holds
    await usdAmount.fill("5");
    await expect(page.getByRole("alert")).toHaveText(/You can pay up to \d+(\.\d{1,4})? ERG$/);

    await usdAmount.fill("1");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(ergAmount).not.toHaveValue("");
    await openDetails(page);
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

  test("keeps the network fee picked when its settings open again", async ({ popup, chain }) => {
    addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigUSD/);
    await page.getByPlaceholder("0").first().fill("1");
    await openDetails(page);
    const fee = page.locator("[data-swap-network-fee]");
    await expect(fee).toContainText("0.0022 ERG");

    // each opening mounts the settings again, which must start from the fee in use
    await page.locator("[data-swap-adjust-fee]").click();
    await expect(fee).toContainText("0.0022 ERG");
    await page.getByRole("slider").press("ArrowRight");
    await expect(fee).toContainText("0.0033 ERG");
    await page.keyboard.press("Escape");

    await page.locator("[data-swap-adjust-fee]").click();
    await expect(page.getByRole("slider")).toHaveAttribute("aria-valuenow", "3");
    await expect(fee).toContainText("0.0033 ERG");
  });

  test("keeps the network fee settings when the fee leaves no route", async ({ popup, chain }) => {
    addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigUSD/);
    await page.getByPlaceholder("0").first().fill("1");
    await openDetails(page);
    await page.locator("[data-swap-adjust-fee]").click();
    const slider = page.getByRole("slider");
    // 1.1 ERG, more than the ERG paid
    await slider.press("End");

    await expect(page.getByRole("alert")).toHaveText(
      /You need to pay at least [\d.]+ ERG or lower the network fee$/
    );
    await expect(page.locator("[data-swap-route]")).toHaveCount(0);
    await expect(page.locator("[data-swap-network-fee]")).toContainText("1.1 ERG");

    await slider.press("Home");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.locator("[data-swap-route]")).toHaveText("via ErgoDEX");
  });

  test("picks a popular token at a click", async ({ popup, chain }) => {
    addErgoDexPool(chain);
    await popup.navigate("swap");
    const page = popup.page;
    const picks = page.getByRole("group", { name: "Popular" }).getByRole("button");

    // at the snapshot's 308% the bank mints SigRSV out of its reserves, deeper than the SigUSD
    // pool; SigUSD it doesn't mint, so it ranks by its pool
    await expect(picks.first()).toHaveText("SigRSV");
    await expect(picks).toHaveText(["SigRSV", "SigUSD"]);

    await picks.filter({ hasText: "SigRSV" }).click();
    // once picked, the token shows in the field and the picks step aside
    await expect(page.locator("#swap-to").getByRole("button", { name: "SigRSV" })).toBeVisible();
    await expect(picks).toHaveCount(0);
    await page.getByPlaceholder("0").first().fill("1");
    await openDetails(page);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "sigmausd");
  });

  test("buys SigRSV from the bank when it pays more than a pool", async ({ popup, chain }) => {
    // SigRSV at about five times the bank's price
    addErgoDexPool(chain, { tokenId: reserveCoinId, nanoErgs: 1_000n * ERG, tokens: 1_000_000n });
    await popup.navigate("swap");
    const page = popup.page;

    await pickToAsset(page, /SigRSV/);
    await page.getByPlaceholder("0").first().fill("1");
    await openDetails(page);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "sigmausd");
    await openRouteDetails(page);
    await expect(page.locator("[data-swap-reserve-ratio]")).toHaveText(/^\d+%$/);
    await expect(page.locator("[data-swap-price-impact]")).toHaveCount(0);
    await closeRouteDetails(page);

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(SIGMA_USD_PARAMETERS.contract);
  });

  test("chains a mint on the bank box of a pending one", async ({ popup, chain }) => {
    await popup.navigate("swap");
    const page = popup.page;
    await pickToAsset(page, /SigRSV/);

    for (let i = 1; i <= 2; i++) {
      const [ergAmount, rsvAmount] = await page.getByPlaceholder("0").all();
      await ergAmount.fill("1");
      await expect(rsvAmount).not.toHaveValue("");
      await signSwap(page);
      await expect.poll(() => chain.submitted.length).toBe(i);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }

    const [first, second] = chain.submitted;
    expect(second.inputs[0].boxId).toBe(first.outputs[0].boxId);
  });

  test("reads the rate of a pending oracle update", async ({ popup, chain }) => {
    await popup.navigate("swap");
    const page = popup.page;
    await pickToAsset(page, /SigRSV/);

    const [ergAmount, rsvAmount] = await page.getByPlaceholder("0").all();
    await ergAmount.fill("1");
    await expect(rsvAmount).not.toHaveValue("");
    const before = await rsvAmount.inputValue();

    // half the nanoERGs per cent, so ERG is worth twice as much
    const updated = updateOracle(chain, oracle, 1_647_909_417n);
    await expect(rsvAmount).not.toHaveValue(before);

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();
    expect(chain.submitted[0].dataInputs).toEqual([{ boxId: updated.boxId }]);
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
    await openDetails(page);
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

    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.getByRole("option", { name: /DeepToken/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /TestToken/ })).toHaveCount(0);
    await expect(page.getByRole("option", { name: /ergold/ })).toHaveCount(0);
    // deepest first: the bank mints SigRSV out of its reserves, but not SigUSD, which has no pool
    await expect(page.getByRole("option")).toContainText(["SigRSV", "DeepToken", "SigUSD"]);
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

    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.getByRole("option", { name: /SigUSD/ })).toBeVisible();
    await expect(page.getByRole("option", { name: /TestToken/ })).toHaveCount(0);
    await page.getByRole("option", { name: /SigUSD/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);

    await page.getByRole("button", { name: "ERG" }).first().click();
    await page.getByRole("option", { name: /TestToken/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);

    // a tenth of the pool's tokens moves its price by about as much, shown even when closed
    await page.getByPlaceholder("0").first().fill("100");
    await expect(page.locator("[data-swap-impact-warning]")).toHaveText(
      /^\s*Large price difference \(\d+(\.\d+)?%\)\s*$/
    );

    await page.getByPlaceholder("0").first().fill("10");
    await expect(page.locator("[data-swap-impact-warning]")).toHaveCount(0);
    await openDetails(page);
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

    await page.getByRole("button", { name: "Select", exact: true }).click();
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
    await expect(page.getByRole("alert")).toHaveText(/You need to pay at least [\d.]+ ERG$/);
    await expect(page.getByRole("button", { name: "Swap" })).toBeDisabled();

    // more SigUSD than the pool holds
    await usdAmount.fill("30000");
    await expect(page.getByRole("alert")).toHaveText(/You can receive up to [\d,.]+ SigUSD$/);
    await expect(page.getByRole("button", { name: "Swap" })).toBeDisabled();
  });

  test("sells a token for less ERG than a box can hold, not for less than the fees", async ({
    popup,
    chain
  }) => {
    // a TestToken is worth about 0.025 ERG here
    const pool = addErgoDexPool(chain, {
      tokenId: TEST_TOKEN.tokenId,
      nanoErgs: ERG,
      tokens: 4_000n
    });
    await popup.navigate("swap");
    const page = popup.page;

    await page.getByRole("button", { name: "ERG" }).first().click();
    await page.getByRole("option", { name: /TestToken/ }).click();
    await expect(page.getByRole("option")).toHaveCount(0);
    const [tokenAmount, ergAmount] = await page.getByPlaceholder("0").all();

    // worth less than the network fee: selling would cost ERG
    await tokenAmount.fill("0.01");
    await expect(page.getByRole("alert")).toHaveText(/You need to pay at least [\d.]+ TestToken$/);

    // about 0.0024 ERG, of which the network fee leaves too little for a box of its own
    await tokenAmount.fill("0.1");
    await openDetails(page);
    await expect(page.locator("[data-swap-route]")).toHaveAttribute("data-route-kind", "ergodex");
    // too little for the service fee to fill a box, so it's waived
    await expect(page.locator("[data-swap-fee=service]")).toContainText(/0%.*\b0 ERG/);
    const received = BigInt(Math.round(Number(await ergAmount.inputValue()) * 1e9));
    expect(received).toBeGreaterThan(0n);
    expect(received).toBeLessThan(1_000_000n);

    await signSwap(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();

    const [tx] = chain.submitted;
    expect(tx.outputs[0].ergoTree).toBe(pool.ergoTree);
    expect(BigInt(pool.value) - BigInt(tx.outputs[0].value)).toBe(received + NETWORK_FEE);
  });

  test("can't be signed by read-only wallets", async ({ popup }) => {
    const page = popup.page;
    await page.evaluate(async () => {
      const items = await chrome.storage.local.get<Record<string, object>>(null);
      for (const [key, wallet] of Object.entries(items)) {
        if (!key.startsWith("wallet:")) continue;
        await chrome.storage.local.set({ [key]: { ...wallet, type: "readonly" } });
      }
    });
    await page.reload();

    await popup.navLink("swap").click();
    await expect(popup.page.locator("#swap-submit")).toBeDisabled();
  });
});
