import { domainToASCII } from "node:url";
import { BatchAVLProver } from "@ergots/avltree";
import { ErgoAddress } from "@fleet-sdk/core";
import { blake2b256, hex, sha256, utf8 } from "@fleet-sdk/crypto";
import { SByte, SColl, SLong } from "@fleet-sdk/serializer";
import type { PoolBox } from "@hergmes/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getBox, getHeight } from "@/chains/ergo/services/hergmesService";
import names from "../../../../tests/e2e/fixtures/data/names.json";
import { isName, NAME_REGISTRY, NameLookupError, nameService, normalizeName } from "./nameService";

const settings = vi.hoisted(() => ({ nameServiceUrl: "https://names.mewfinance.com/api" }));

vi.mock("@/chains/ergo/services/hergmesService", () => ({ getBox: vi.fn(), getHeight: vi.fn() }));
vi.mock("@/extension/background/settings", () => ({ getSettings: async () => settings }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const NAME = "hq3r.erg";
const ADDRESS = "9gvDVNy1XvDeFoi4ZHn5v6u3tFRECMXGKbwuHbijJu6Z2hLQTQz";
const OTHER_ADDRESS = "9fJiyM6A77VGoN6rNy6dYzYdaJ5JqLKfChoX1QXCYS6kPs4bXBp";
const TOKEN_ID = "bd14e553d172b6fcb171151d891a82fc045a45e5219af1e1830c3c06d5f23c7e";
const OTHER_TOKEN_ID = "bb".repeat(32);
const BOX_ID = "d8b1c20cff0f119d67a84fd60525f33da80350f0ea02d6bbe8b59f6abc2d5cb9";
const REGISTRAR_BOX_ID = "cc".repeat(32);
const EXPIRY = 2144496;
const HEIGHT = 1915070;

/** A registrar directory mapping each name to its record NFT, and lookup proofs against it. */
function directoryOf(entries: [name: string, tokenId: string][]) {
  const key = (name: string) => blake2b256(utf8.decode(name));
  const prover = new BatchAVLProver(32, 32);
  for (const [name, tokenId] of entries) {
    prover.performOneOperation({ tag: "Insert", key: key(name), value: hex.decode(tokenId) });
  }
  prover.generateProof();

  return {
    digest: hex.encode(prover.digest()),
    proofOf(name: string) {
      prover.performOneOperation({ tag: "Lookup", key: key(name) });
      return hex.encode(prover.generateProof());
    }
  };
}

const directory = directoryOf([
  ["alice.erg", "01".repeat(32)],
  [NAME, TOKEN_ID],
  ["zed.ergo", "02".repeat(32)]
]);

const answer = {
  name: NAME,
  address: ADDRESS,
  controller: ADDRESS,
  expiryHeight: EXPIRY,
  tokenId: TOKEN_ID,
  recordBoxId: BOX_ID,
  registry: "v6",
  registryNftId: NAME_REGISTRY.registryNftId,
  registrarBoxId: REGISTRAR_BOX_ID,
  proof: directory.proofOf(NAME),
  height: HEIGHT
};

const recordBox: PoolBox = {
  boxId: BOX_ID,
  transactionId: "ee".repeat(32),
  index: 1,
  value: "1000000",
  ergoTree: names.recordErgoTree,
  creationHeight: 1914766,
  inclusionHeight: 1914768,
  assets: [{ tokenId: TOKEN_ID, amount: "1" }],
  additionalRegisters: {
    R4: "08cd033bf7c61bd148b86fa6dd89a1d199a34173653abe20eaf468afc9302c21d906e0",
    R5: "08cd033bf7c61bd148b86fa6dd89a1d199a34173653abe20eaf468afc9302c21d906e0",
    R6: "05e0e38502",
    R7: "0e08687133722e657267",
    R8: "0500",
    R9: "0500"
  }
};

function registrarWith(digest: string, changes: Partial<PoolBox> = {}): PoolBox {
  return {
    boxId: REGISTRAR_BOX_ID,
    transactionId: "ef".repeat(32),
    index: 0,
    value: "10000000",
    ergoTree: names.registrarErgoTree,
    creationHeight: HEIGHT - 3,
    inclusionHeight: HEIGHT - 2,
    assets: [{ tokenId: NAME_REGISTRY.registryNftId, amount: "1" }],
    additionalRegisters: { R4: "0e00", R5: `64${digest}03200120` },
    ...changes
  };
}

const registrarBox = registrarWith(directory.digest);

function p2pkRegister(address: string) {
  return "08cd" + hex.encode(ErgoAddress.decode(address).getPublicKeys()[0]);
}

function longRegister(value: number) {
  return SLong(BigInt(value)).toHex();
}

function bytesRegister(value: string) {
  return SColl(SByte, utf8.decode(value)).toHex();
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

function setup({
  response = jsonResponse(200, answer) as Response | Error,
  // null: spent, or not on chain
  registrar = registrarBox as PoolBox | null,
  record = recordBox as PoolBox | null,
  chainError = undefined as Error | undefined,
  height = HEIGHT as number | null
} = {}) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    void [url, init];
    if (response instanceof Error) throw response;
    return response.clone();
  });
  vi.stubGlobal("fetch", fetch);
  vi.mocked(getBox).mockImplementation(async (boxId) => {
    if (chainError) throw chainError;
    if (boxId === REGISTRAR_BOX_ID) return registrar ?? undefined;
    if (boxId === BOX_ID) return record ?? undefined;
  });
  vi.mocked(getHeight).mockImplementation(async () => height ?? undefined);

  return { service: nameService, fetch, getBox: vi.mocked(getBox) };
}

function withBox(changes: Partial<PoolBox>, registers: Record<string, string> = {}) {
  return {
    ...recordBox,
    ...changes,
    additionalRegisters: { ...recordBox.additionalRegisters, ...registers }
  };
}

async function lookupError(promise: Promise<unknown>) {
  const error = await promise.catch((e) => e);
  expect(error).toBeInstanceOf(NameLookupError);
  return (error as NameLookupError).reason;
}

describe("isName", () => {
  it("should recognise .erg and .ergo names", () => {
    expect(isName("alice.erg")).toBe(true);
    expect(isName("alice.ergo")).toBe(true);
    expect(isName("a.erg")).toBe(true);
    expect(isName("7.ergo")).toBe(true);
    expect(isName("my-name-1.erg")).toBe(true);
    expect(isName("a".repeat(63) + ".erg")).toBe(true);
  });

  it("should recognise names with emoji, counting an emoji as one character", () => {
    expect(isName("\u{1F431}.erg")).toBe(true); // cat face
    expect(isName("cat-\u{1F431}\u{1F680}.ergo")).toBe(true);
  });

  it("should only recognise names with a DNS form of their own", () => {
    expect(isName("\u{1F431}.erg")).toBe(true); // its DNS form is xn--5o8h.erg
    // that DNS form, typed as a name, would be a different name on chain
    expect(isName("xn--5o8h.erg")).toBe(false);
    expect(isName("xn--abc.ergo")).toBe(false);
    expect(isName("xn-abc.erg")).toBe(true);
    // emoji whose DNS form is other text: U+1F21A maps to "無"
    expect(isName("\u{1F21A}.erg")).toBe(false);
    expect(isName("\u{1FFFD}.erg")).toBe(false); // unassigned
    expect(isName("\u{1F90C}.erg")).toBe(true); // in a listed range
    expect(isName("\u{1F6D8}.erg")).toBe(false); // outside the listed ranges
  });

  it("should refuse letter and digit forms, which Registrar V6 doesn't allow", () => {
    // squared letters that read "alice"
    expect(isName("\u{1F130}\u{1F13B}\u{1F138}\u{1F132}\u{1F134}.erg")).toBe(false);
    for (const codePoint of [0x1f100, 0x1f13f, 0x1f140, 0x1f150, 0x1f16f, 0x1f190]) {
      expect(isName(`${String.fromCodePoint(codePoint)}.erg`)).toBe(false);
    }
    expect(isName("\u{1F170}.erg")).toBe(true); // negative squared A
    expect(isName("\u{1F197}.erg")).toBe(true); // squared OK
    expect(isName("\u{1F1FA}\u{1F1F8}.erg")).toBe(true); // US flag
    expect(isName("\u{1F191}.erg")).toBe(true); // squared CL
  });

  it("should refuse Symbols for Legacy Computing, which Registrar V6 doesn't allow", () => {
    expect(isName("\u{1FB00}.erg")).toBe(false);
    expect(isName("\u{1FBF1}.erg")).toBe(false); // segmented digit one
    expect(isName("a\u{1FBCA}b.ergo")).toBe(false);
    expect(isName("\u{1FAF8}\u{1FC00}.erg")).toBe(false); // U+1FC00 is unassigned
    expect(isName("\u{1FAF8}.erg")).toBe(true); // just below the range
  });

  it("should refuse names whose DNS label is over 63 characters", () => {
    const emoji = (count: number) =>
      Array.from({ length: count }, (_, i) => String.fromCodePoint(0x1f300 + i * 37)).join("");

    expect(domainToASCII(`${emoji(26)}.erg`).split(".")[0]).toHaveLength(61);
    expect(isName(`${emoji(26)}.erg`)).toBe(true);
    expect(domainToASCII(`${emoji(27)}.erg`).split(".")[0]).toHaveLength(64);
    expect(isName(`${emoji(27)}.erg`)).toBe(false);
    // repeated emoji compress well, so many of them still fit
    expect(isName("\u{1F431}".repeat(40) + ".erg")).toBe(true);
    expect(isName("\u{1F431}".repeat(64) + ".erg")).toBe(false);
  });

  it("should trim, lowercase and drop emoji variation selectors", () => {
    expect(isName("  Alice.ERG ")).toBe(true);
    expect(normalizeName("  Alice.ERG ")).toBe("alice.erg");
    expect(normalizeName("\u{1F431}\uFE0F.erg")).toBe("\u{1F431}.erg");
    expect(normalizeName("\u{1F431}\uFE0E.erg")).toBe("\u{1F431}.erg");
    expect(isName("\u{1F431}\uFE0F.erg")).toBe(true);
  });

  it("should not treat other input as a name", () => {
    expect(isName(ADDRESS)).toBe(false);
    expect(isName("")).toBe(false);
    expect(isName(undefined)).toBe(false);
    expect(isName("alice")).toBe(false);
    expect(isName(".erg")).toBe(false);
    expect(isName("a".repeat(64) + ".erg")).toBe(false);
    expect(isName("-alice.erg")).toBe(false);
    expect(isName("alice-.erg")).toBe(false);
    expect(isName("sub.alice.erg")).toBe(false);
    expect(isName("alice.eth")).toBe(false);
    expect(isName("al ice.erg")).toBe(false);
    expect(isName("al_ice.erg")).toBe(false);
  });

  it("should refuse Unicode other than emoji from U+1F000 to U+1FFFF", () => {
    expect(isName("\u0430lice.erg")).toBe(false); // Cyrillic "а"
    expect(isName("caf\u00e9.erg")).toBe(false); // accented "é"
    expect(isName("\u2764.erg")).toBe(false); // heavy black heart, below the emoji range
    expect(isName("\u{1F469}\u200D\u{1F4BB}.erg")).toBe(false); // joined emoji
    expect(isName("\u{20000}.erg")).toBe(false); // above the emoji range
  });
});

describe("name resolution", () => {
  it("should pin Registrar V6 and Name Record V3", () => {
    const hash = (tree: string) => hex.encode(sha256(hex.decode(tree)));
    expect(NAME_REGISTRY.registrarTreeHash).toBe(hash(names.registrarErgoTree));
    expect(NAME_REGISTRY.recordTreeHash).toBe(hash(names.recordErgoTree));
    expect(NAME_REGISTRY.registryNftId).toBe(names.registryNftId);
  });

  it("should resolve a name the registrar's directory and its record box confirm", async () => {
    const { service, fetch, getBox } = setup();

    await expect(service.resolve(" HQ3R.erg")).resolves.toEqual({
      status: "resolved",
      name: NAME,
      address: ADDRESS,
      expiryHeight: EXPIRY,
      height: HEIGHT
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://names.mewfinance.com/api/v1/resolve?name=hq3r.erg",
      { signal: expect.any(AbortSignal) }
    );
    expect(getBox.mock.calls).toEqual([[REGISTRAR_BOX_ID], [BOX_ID]]);
  });

  const otherDirectory = directoryOf([["alice.erg", "01".repeat(32)]]);
  const remapped = directoryOf([[NAME, OTHER_TOKEN_ID]]);
  const withProof = (proof: string) => ({ response: jsonResponse(200, { ...answer, proof }) });

  it.each([
    ["a proof for another name", withProof(directory.proofOf("alice.erg"))],
    ["a proof that doesn't decode", withProof("00")],
    ["a proof against another directory", { registrar: registrarWith(otherDirectory.digest) }],
    [
      "a directory that maps the name to another NFT",
      { registrar: registrarWith(remapped.digest), ...withProof(remapped.proofOf(NAME)) }
    ],
    [
      "a registrar box with another contract",
      { registrar: registrarWith(directory.digest, { ergoTree: names.recordErgoTree }) }
    ],
    [
      "a registrar box without the registry NFT",
      { registrar: registrarWith(directory.digest, { assets: recordBox.assets }) }
    ],
    [
      "a registrar box with another token too",
      {
        registrar: registrarWith(directory.digest, {
          assets: [...registrarBox.assets, { tokenId: OTHER_TOKEN_ID, amount: "1" }]
        })
      }
    ],
    [
      "a registrar box without a directory",
      { registrar: { ...registrarBox, additionalRegisters: { R4: "0e00", R5: "0e00" } } }
    ],
    [
      "a directory of other key sizes",
      {
        registrar: {
          ...registrarBox,
          additionalRegisters: { R5: `64${directory.digest}03080120` }
        }
      }
    ]
  ])("should fail on %s", async (_, chain) => {
    const { service } = setup(chain);
    expect(await lookupError(service.resolve(NAME))).toBe("unverified");
  });

  it.each([
    ["registrar box was spent", { registrar: null }],
    [
      "registrar box is still pending",
      { registrar: { ...registrarBox, inclusionHeight: undefined } }
    ],
    ["record box was spent", { record: null }],
    ["record box is still pending", { record: { ...recordBox, inclusionHeight: undefined } }]
  ])("should ask to try again when the %s", async (_, chain) => {
    const { service } = setup(chain);
    expect(await lookupError(service.resolve(NAME))).toBe("unavailable");
  });

  it.each(["xn--5o8h.erg", "\u{1F130}.erg", "\u{1F21A}.erg", "alice"])(
    "should refuse %s without asking the service",
    async (input) => {
      const { service, fetch } = setup();
      await expect(service.resolve(input)).rejects.toThrow("Not a name");
      expect(fetch).not.toHaveBeenCalled();
    }
  );

  const notFound = (name: string, status: string, fields: object = {}) =>
    jsonResponse(404, {
      error: "",
      name,
      status,
      registry: "v6",
      registrarBoxId: REGISTRAR_BOX_ID,
      proof: directory.proofOf(name),
      ...fields
    });

  it("should confirm a name isn't registered by the directory's proof", async () => {
    const { service, getBox } = setup({ response: notFound("nobody.erg", "not_registered") });

    await expect(service.resolve("nobody.erg")).resolves.toEqual({
      status: "not_registered",
      name: "nobody.erg"
    });
    expect(getBox.mock.calls).toEqual([[REGISTRAR_BOX_ID]]);
  });

  it("should not take the service's word that a name in the directory isn't registered", async () => {
    const { service } = setup({ response: notFound(NAME, "not_registered") });
    expect(await lookupError(service.resolve(NAME))).toBe("unverified");
  });

  it("should report a name the directory doesn't hold as not registered", async () => {
    const { service } = setup({
      registrar: registrarWith(otherDirectory.digest),
      ...withProof(otherDirectory.proofOf(NAME))
    });
    await expect(service.resolve(NAME)).resolves.toEqual({ status: "not_registered", name: NAME });
  });

  it.each([
    ["expired", { height: EXPIRY }, "expired"],
    ["expired", {}, "resolved"],
    ["invalid", { record: withBox({ creationHeight: EXPIRY - 789_841 }) }, "invalid"]
  ])("should check a %s answer on the record box", async (status, chain, expected) => {
    const response = notFound(NAME, status, { tokenId: TOKEN_ID, recordBoxId: BOX_ID });
    const { service } = setup({ response, ...chain });
    await expect(service.resolve(NAME)).resolves.toMatchObject({ status: expected, name: NAME });
  });

  it("should fail on a negative answer without a proof", async () => {
    const response = jsonResponse(404, { error: "", name: NAME, status: "not_registered" });
    expect(await lookupError(setup({ response }).service.resolve(NAME))).toBe("unverified");
  });

  it("should fail on a name in the directory without its record box", async () => {
    const response = notFound(NAME, "invalid", { tokenId: TOKEN_ID, recordBoxId: null });
    expect(await lookupError(setup({ response }).service.resolve(NAME))).toBe("unverified");
  });

  it("should take the address and expiry from the record box, not the answer", async () => {
    const { service } = setup({
      record: withBox({}, { R5: p2pkRegister(OTHER_ADDRESS), R6: longRegister(EXPIRY + 1) })
    });
    await expect(service.resolve(NAME)).resolves.toMatchObject({
      status: "resolved",
      address: OTHER_ADDRESS,
      expiryHeight: EXPIRY + 1
    });
  });

  describe("with another resolver in settings", () => {
    afterEach(() => {
      settings.nameServiceUrl = "https://names.mewfinance.com/api";
    });

    it("should ask it", async () => {
      settings.nameServiceUrl = "https://resolver.example/names/api/";
      const { service, fetch } = setup();

      await expect(service.resolve(NAME)).resolves.toMatchObject({ status: "resolved" });
      expect(fetch).toHaveBeenCalledExactlyOnceWith(
        "https://resolver.example/names/api/v1/resolve?name=hq3r.erg",
        expect.anything()
      );
    });
  });

  it.each([
    ["a stale index", jsonResponse(502, { error: "stale" })],
    ["a server error", new Response("oops", { status: 500 })],
    ["a rejected request", jsonResponse(400, { error: "bad name" })],
    ["a 404 without status", jsonResponse(404, { error: "not found" })],
    ["a network error", new TypeError("Failed to fetch")]
  ])("should fail on %s", async (_, response) => {
    const { service } = setup({ response });
    expect(await lookupError(service.resolve(NAME))).toBe("unavailable");
  });

  it.each([
    ["another name", { ...answer, name: "other.erg" }],
    ["a malformed record box id", { ...answer, recordBoxId: "abc" }],
    ["an unknown registry", { ...answer, registry: "v7" }],
    ["the retired V5 registry", { ...answer, registry: "v5" }],
    ["no registrar box", { ...answer, registrarBoxId: undefined }],
    ["no proof", { ...answer, proof: undefined }],
    ["a proof that isn't hex", { ...answer, proof: "0x00" }],
    ["an oversized proof", { ...answer, proof: "00".repeat(4097) }]
  ])("should fail when the service answers with %s", async (_, body) => {
    const { service, getBox } = setup({ response: jsonResponse(200, body) });
    expect(await lookupError(service.resolve(NAME))).toBe("unverified");
    expect(getBox).not.toHaveBeenCalled();
  });

  it.each([
    ["another contract", withBox({ ergoTree: names.registrarErgoTree })],
    [
      "an extra token",
      withBox({ assets: [...recordBox.assets, { tokenId: BOX_ID, amount: "1" }] })
    ],
    ["more than one copy", withBox({ assets: [{ tokenId: TOKEN_ID, amount: "2" }] })],
    ["another NFT", withBox({ assets: [{ tokenId: OTHER_TOKEN_ID, amount: "1" }] })],
    ["another name", withBox({}, { R7: bytesRegister("other.erg") })],
    ["a name with a variation selector", withBox({}, { R7: bytesRegister("hq3r\uFE0F.erg") })],
    ["an unreadable address", withBox({}, { R5: "0e00" })],
    ["an unreadable expiry", withBox({}, { R6: "0e00" })]
  ])("should fail when the record box has %s", async (_, record) => {
    const { service } = setup({ record });
    expect(await lookupError(service.resolve(NAME))).toBe("unverified");
  });

  it("should fail when the chain can't be read", async () => {
    const timeout = new Error("timeout");
    expect(await lookupError(setup({ chainError: timeout }).service.resolve(NAME))).toBe(
      "unavailable"
    );
    expect(await lookupError(setup({ height: null }).service.resolve(NAME))).toBe("unavailable");
  });

  it("should treat a record as expired at the wallet's own height", async () => {
    const { service } = setup({ height: EXPIRY });
    await expect(service.resolve(NAME)).resolves.toEqual({ status: "expired", name: NAME });
  });

  it("should resolve a name with emoji by its canonical bytes", async () => {
    const name = "\u{1F431}.erg";
    const emoji = directoryOf([[name, TOKEN_ID]]);
    const { service, fetch } = setup({
      response: jsonResponse(200, { ...answer, name, proof: emoji.proofOf(name) }),
      registrar: registrarWith(emoji.digest),
      record: withBox({}, { R7: bytesRegister(name) })
    });

    await expect(service.resolve("\u{1F431}\uFE0F.ERG")).resolves.toMatchObject({
      status: "resolved",
      name,
      address: ADDRESS
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "https://names.mewfinance.com/api/v1/resolve?name=%F0%9F%90%B1.erg",
      expect.anything()
    );
  });

  it("should reject a record with an expiry the contract can't produce", async () => {
    const atLimit = setup({ record: withBox({ creationHeight: EXPIRY - 789_840 }) });
    await expect(atLimit.service.resolve(NAME)).resolves.toMatchObject({ status: "resolved" });

    const tooFar = setup({ record: withBox({ creationHeight: EXPIRY - 789_841 }) });
    await expect(tooFar.service.resolve(NAME)).resolves.toEqual({ status: "invalid", name: NAME });
  });
});
