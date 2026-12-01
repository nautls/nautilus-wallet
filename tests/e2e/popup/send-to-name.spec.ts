import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { BatchAVLProver } from "@ergots/avltree";
import { ErgoAddress } from "@fleet-sdk/core";
import { blake2b256, hex, utf8 } from "@fleet-sdk/crypto";
import { SByte, SColl, SLong } from "@fleet-sdk/serializer";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, fundWallet, test } from "../fixtures/test";
import { RECIPIENT_ADDRESS, WALLET_A } from "../fixtures/wallets";
import { EXTERNAL_ADDRESS, type MockBox, type MockChain } from "../mocks/chain";

const { registryNftId, registrarErgoTree, recordErgoTree } = JSON.parse(
  readFileSync(new URL("../fixtures/data/names.json", import.meta.url), "utf8")
) as { registryNftId: string; registrarErgoTree: string; recordErgoTree: string };

const RESOLVE_URL = "https://names.mewfinance.com/api/v1/resolve?**";
const NAME = "alice.erg";

const hex32 = () => randomBytes(32).toString("hex");
const treeOf = (address: string) => ErgoAddress.decode(address).ergoTree;
const keyOf = (name: string) => blake2b256(utf8.decode(name));

function p2pk(address: string) {
  // a P2PK ErgoTree is "0008cd" + public key; the register holds the SigmaProp "08cd" + key
  return treeOf(address).slice(2);
}

function chainBox(chain: MockChain, fields: Partial<MockBox>): MockBox {
  return {
    boxId: hex32(),
    transactionId: hex32(),
    index: 0,
    value: "1000000",
    creationHeight: chain.height - 50,
    ergoTree: "",
    assets: [],
    additionalRegisters: {},
    ...fields
  };
}

/**
 * The registrar box, holding the registry NFT and, in R5, the directory of the names it issued:
 * an AVL tree from each name's blake2b256 to its record NFT. Each registration spends it and
 * creates it again with the name added.
 */
class Registrar {
  readonly box: MockBox;
  #directory = new BatchAVLProver(32, 32);

  constructor(chain: MockChain) {
    this.box = chainBox(chain, {
      ergoTree: registrarErgoTree,
      assets: [{ tokenId: registryNftId, amount: "1" }]
    });
    this.#publish();
    chain.addBox(this.box);
  }

  register(name: string, tokenId: string) {
    const key = keyOf(name);
    const tag = this.#directory.unauthenticatedLookup(key) ? "Update" : "Insert";
    this.#directory.performOneOperation({ tag, key, value: hex.decode(tokenId) });
    this.#directory.generateProof();
    this.box.boxId = hex32();
    this.#publish();
  }

  proofOf(name: string) {
    this.#directory.performOneOperation({ tag: "Lookup", key: keyOf(name) });
    return hex.encode(this.#directory.generateProof());
  }

  #publish() {
    const digest = hex.encode(this.#directory.digest());
    this.box.additionalRegisters = { R4: "0e00", R5: `64${digest}03200120` };
  }
}

type NameRecord = { box: MockBox; answer: () => Record<string, unknown> };

/**
 * Puts a V6 name record on the chain and returns it with the resolver API's answer for it, read
 * when asked. Unless `issued` is false, the registrar issues its NFT for the name; otherwise it
 * stands for an NFT anyone can mint into a box with the record contract and the name in R7.
 */
function addNameRecord(
  chain: MockChain,
  registrar: Registrar,
  address: string,
  { issued = true } = {}
): NameRecord {
  const expiryHeight = chain.height + 100_000;
  const tokenId = hex32();
  const box = chainBox(chain, {
    index: 1,
    value: "2000000",
    ergoTree: recordErgoTree,
    assets: [{ tokenId, amount: "1" }],
    additionalRegisters: {
      R4: p2pk(address),
      R5: p2pk(address),
      R6: SLong(BigInt(expiryHeight)).toHex(),
      R7: SColl(SByte, utf8.decode(NAME)).toHex()
    }
  });
  chain.addBox(box);
  if (issued) registrar.register(NAME, tokenId);

  return {
    box,
    answer: () => ({
      name: NAME,
      address: ErgoAddress.fromErgoTree("00" + box.additionalRegisters.R5).encode(),
      controller: address,
      expiryHeight,
      tokenId,
      recordBoxId: box.boxId,
      registry: "v6",
      registryNftId,
      registrarBoxId: registrar.box.boxId,
      proof: registrar.proofOf(NAME),
      height: chain.height
    })
  };
}

/**
 * Serves the resolver API from `answers`; names it doesn't hold are not registered, with the
 * registrar's proof of that.
 */
async function serveResolver(
  context: BrowserContext,
  registrar: Registrar,
  answers: () => Record<string, (() => unknown) | unknown>,
  url = RESOLVE_URL
) {
  const requests: string[] = [];
  await context.route(url, (route) => {
    const name = new URL(route.request().url()).searchParams.get("name") ?? "";
    requests.push(name);

    const found = answers()[name];
    const answer = typeof found === "function" ? found() : found;
    if (answer === 502) return route.fulfill({ status: 502, json: { error: "stale" } });
    if (answer) return route.fulfill({ json: answer });
    return route.fulfill({
      status: 404,
      json: {
        error: "This name is not registered.",
        name,
        status: "not_registered",
        registry: "v6",
        registrarBoxId: registrar.box.boxId,
        proof: registrar.proofOf(name)
      }
    });
  });

  return requests;
}

function reviewDrawer(page: Page) {
  return page.getByRole("dialog").filter({ hasText: "Transaction review" });
}

async function sign(page: Page) {
  const drawer = reviewDrawer(page);
  await drawer.getByRole("textbox", { name: / password$/ }).fill(WALLET_A.password);
  await drawer.getByRole("button", { name: "Sign" }).click();
}

const paidTo = (chain: MockChain, address: string) =>
  chain.submitted.some((tx) => tx.outputs.some((o) => o.ergoTree === treeOf(address)));

async function fillRecipient(page: Page, recipient: string, ergAmount = "1") {
  await page.locator("#recipient-0").fill(recipient);
  await page.getByPlaceholder("0").first().fill(ergAmount);
}

test.describe("send to a name", () => {
  test.beforeEach(async ({ chain, popup }) => {
    await fundWallet(chain, WALLET_A);
    await popup.importWallet(WALLET_A);
    await popup.navigate("send");
  });

  test("sends to the address the name resolves to", async ({ popup, chain, context }) => {
    const page = popup.page;
    const registrar = new Registrar(chain);
    const record = addNameRecord(chain, registrar, RECIPIENT_ADDRESS);
    const requests = await serveResolver(context, registrar, () => ({ [NAME]: record.answer }));

    await fillRecipient(page, " Alice.ERG", "1.5");
    await expect(page.locator('[data-resolved-address="0"]')).toHaveText(
      `Sends to ${RECIPIENT_ADDRESS}`
    );
    // the field was left while the lookup ran; its result must clear the pending state
    await expect(page.locator("[data-form-error]")).toHaveCount(0);

    await page.getByRole("button", { name: "Send", exact: true }).click();
    const drawer = reviewDrawer(page);
    await expect(drawer.locator('[data-receiver-name="0"]')).toHaveText(NAME);
    await expect(drawer.getByText(RECIPIENT_ADDRESS)).toBeVisible();

    // looked up while typing and again before the review opens
    expect(requests).toEqual([NAME, NAME]);

    await sign(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();
    // and once more after the user confirms
    expect(requests).toEqual([NAME, NAME, NAME]);

    const [tx] = chain.submitted;
    const payment = tx.outputs.find((o) => o.ergoTree === treeOf(RECIPIENT_ADDRESS));
    expect(payment?.value.toString()).toBe("1500000000");
  });

  test("doesn't send when a name can't be resolved", async ({ popup, chain, context }) => {
    const page = popup.page;
    const send = page.getByRole("button", { name: "Send", exact: true });
    const registrar = new Registrar(chain);
    const record = addNameRecord(chain, registrar, RECIPIENT_ADDRESS);
    const wrongAddress = () => ({
      ...record.answer(),
      name: "liar.erg",
      address: EXTERNAL_ADDRESS
    });
    await serveResolver(context, registrar, () => ({
      "down.erg": 502,
      "liar.erg": wrongAddress
    }));

    await fillRecipient(page, "nobody.erg");
    await send.click();
    await expect(page.getByText("This name isn't registered")).toBeVisible();

    await fillRecipient(page, "down.erg");
    await send.click();
    await expect(page.getByText("Couldn't look up this name right now")).toBeVisible();

    // the API passes off alice.erg's record and proof as liar.erg's; the proof covers the whole
    // directory here, so it shows liar.erg isn't in it
    await fillRecipient(page, "liar.erg");
    await send.click();
    await expect(page.getByText("This name isn't registered")).toBeVisible();
    await expect(page.locator('[data-resolved-address="0"]')).toHaveCount(0);

    await expect(page.locator('[data-resolved-address="0"]')).toHaveCount(0);
    await expect(reviewDrawer(page)).toHaveCount(0);
    expect(chain.submitted).toHaveLength(0);
  });

  test("asks again when the name's address changes", async ({ popup, chain, context }) => {
    const page = popup.page;
    const send = page.getByRole("button", { name: "Send", exact: true });
    const registrar = new Registrar(chain);
    let record = addNameRecord(chain, registrar, RECIPIENT_ADDRESS);
    await serveResolver(context, registrar, () => ({ [NAME]: record.answer }));

    await fillRecipient(page, NAME);
    await expect(page.locator('[data-resolved-address="0"]')).toContainText(RECIPIENT_ADDRESS);

    // the name is released and registered again before the user sends
    record = addNameRecord(chain, registrar, EXTERNAL_ADDRESS);
    await send.click();
    await expect(page.getByText("This name's address changed")).toBeVisible();
    await expect(page.locator('[data-resolved-address="0"]')).toContainText(EXTERNAL_ADDRESS);
    await expect(reviewDrawer(page)).toHaveCount(0);

    await send.click();
    const drawer = reviewDrawer(page);
    await expect(drawer.locator('[data-receiver-name="0"]')).toHaveText(NAME);
    await expect(drawer.getByText(EXTERNAL_ADDRESS)).toBeVisible();
  });

  test("doesn't trust a record NFT the registrar didn't issue", async ({
    popup,
    chain,
    context
  }) => {
    const page = popup.page;
    const registrar = new Registrar(chain);
    addNameRecord(chain, registrar, RECIPIENT_ADDRESS);
    const forged = addNameRecord(chain, registrar, EXTERNAL_ADDRESS, { issued: false });
    await serveResolver(context, registrar, () => ({ [NAME]: forged.answer }));

    await fillRecipient(page, NAME);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Couldn't confirm this name on the blockchain")).toBeVisible();

    await expect(page.locator('[data-resolved-address="0"]')).toHaveCount(0);
    await expect(reviewDrawer(page)).toHaveCount(0);
    expect(chain.submitted).toHaveLength(0);
  });

  test("doesn't sign when the name changes while the review is open", async ({
    popup,
    chain,
    context
  }) => {
    const page = popup.page;
    const registrar = new Registrar(chain);
    const record = addNameRecord(chain, registrar, RECIPIENT_ADDRESS);
    const requests = await serveResolver(context, registrar, () => ({ [NAME]: record.answer }));

    await fillRecipient(page, NAME);
    await expect(page.locator('[data-resolved-address="0"]')).toContainText(RECIPIENT_ADDRESS);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(reviewDrawer(page).getByText(RECIPIENT_ADDRESS)).toBeVisible();

    // the owner points the name at another address: the record box is spent and recreated
    record.box.boxId = hex32();
    record.box.additionalRegisters.R5 = p2pk(EXTERNAL_ADDRESS);

    await sign(page);
    await expect(
      page.getByText("This name's address changed. Review it again.", { exact: true })
    ).toBeVisible();
    await expect(reviewDrawer(page)).toHaveCount(0);
    expect(requests).toEqual([NAME, NAME, NAME]);
    expect(chain.submitted).toHaveLength(0);

    // the form shows the new address and asks for another review
    await expect(page.locator('[data-resolved-address="0"]')).toContainText(EXTERNAL_ADDRESS);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(reviewDrawer(page).getByText(EXTERNAL_ADDRESS)).toBeVisible();
    await sign(page);
    await expect(popup.toast("Transaction sent")).toBeVisible();
    expect(paidTo(chain, RECIPIENT_ADDRESS)).toBe(false);
    expect(paidTo(chain, EXTERNAL_ADDRESS)).toBe(true);
  });

  test("asks the name resolver set in settings", async ({ popup, chain, context }) => {
    const page = popup.page;
    const registrar = new Registrar(chain);
    const record = addNameRecord(chain, registrar, RECIPIENT_ADDRESS);
    const answers = () => ({ [NAME]: record.answer });
    const usual = await serveResolver(context, registrar, answers);
    const own = await serveResolver(
      context,
      registrar,
      answers,
      "https://resolver.test/names/api/v1/resolve?**"
    );

    await popup.goto("/settings");
    await page.locator("#name-service-url").fill("https://resolver.test/names/api/");
    await expect(page.locator("[data-form-error]")).toHaveCount(0);

    await popup.navigate("send");
    await fillRecipient(page, NAME);
    await expect(page.locator('[data-resolved-address="0"]')).toContainText(RECIPIENT_ADDRESS);
    expect(own).toContain(NAME);
    expect(usual).toEqual([]);
  });
});
