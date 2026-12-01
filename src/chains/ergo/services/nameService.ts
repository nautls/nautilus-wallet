import type { Box } from "@fleet-sdk/common";
import { blake2b256, hex, sha256, utf8 } from "@fleet-sdk/crypto";
import { verifyAvlLookup } from "@ergots/avltree";
import { addressFromPk } from "@/chains/ergo/addresses";
import { safeSigmaDecode } from "@/chains/ergo/serialization";
import { getBox, getHeight } from "@/chains/ergo/services/hergmesService";
import { punycode } from "@/common/punycode";
import { MAINNET } from "@/constants/ergo";
import { getSettings } from "@/extension/background/settings";

/*
 * Mew Names (`alice.erg`, `alice.ergo`), https://names.mewfinance.com. A name resolver (Mew
 * Finance's by default, or any server running its open-source service) points to the registrar
 * box and the name's record box, with a proof from the registrar's directory of names. The wallet
 * reads both boxes from its own relay and takes every fact from them, so a resolver can't answer
 * anything the chain doesn't say.
 */

/**
 * The canonical Mew Names registry. Every value is pinned in the build; moving to another
 * registry means replacing this object.
 */
export type NameRegistry = {
  /** `registry` in the resolver API's answer. */
  id: string;
  /** NFT held by the registrar box, the only one of its kind. */
  registryNftId: string;
  /** SHA-256 of the registrar's ErgoTree bytes. */
  registrarTreeHash: string;
  /** SHA-256 of the name record's ErgoTree bytes. */
  recordTreeHash: string;
  /** The furthest expiry the record contract allows past its box's creation height. */
  maxExpiryAhead: number;
};

export const NAME_REGISTRY: NameRegistry = {
  id: "v6",
  // Registrar V6, which is compiled with its registry NFT id, operator key and open height
  registryNftId: "741b10bf6847e4272f11326466273ac974fb1d36473ed86e747836e4893a553e",
  registrarTreeHash: "6558ca9b3f56e3f000ba3881217a833ee801bd9499978a886b4bbfbaabd09b3b",
  // Name Record V3
  recordTreeHash: "4765fa94ba09cb2b0da3b3a4e5dea413b68bb9781c6298d0020224c7f938b6a7",
  // Name Record V3 allows an expiry at most three renewal periods plus 1,440 blocks ahead; a
  // record beyond that can only come from a storage-rent spend, and the registrar treats it as
  // released.
  maxExpiryAhead: 789_840
};

/** About 30 days. */
export const NAME_EXPIRY_WARNING_BLOCKS = 21_600;

/**
 * The Registrar V6 rule: 1 to 63 characters, counted in code points, of a-z, 0-9, inner hyphens
 * and emoji from U+1F000 to U+1FFFF, except U+1F100 to U+1F16F and U+1F190 (digits with stops,
 * parenthesized, circled and squared letters, which NFKC maps to letters or digits) and U+1FB00
 * to U+1FBFF (Symbols for Legacy Computing, whose segmented digits look like 0-9). No other
 * Unicode, so letters from other scripts that look like a-z can't occur.
 */
const NAME_PATTERN =
  /^((?!-)(?:[a-z0-9-]|[\u{1F000}-\u{1F0FF}\u{1F170}-\u{1F18F}\u{1F191}-\u{1FAFF}\u{1FC00}-\u{1FFFF}]){1,63}(?<!-))\.(?:erg|ergo)$/u;
const VARIATION_SELECTORS = /[\uFE0E\uFE0F]/gu;
const MAX_DNS_LABEL_LENGTH = 63;

/**
 * Emoji whose DNS form (UTS #46, as in browsers) maps back to the same emoji, as Mew Names lists
 * them. The rest of U+1F000-U+1FFFF is unassigned, not valid in DNS, maps to other text (U+1F21A
 * to "無"), so it would share a web address with another name, or is not a valid V6 character
 * (U+1F100-U+1F16F, U+1F190 and U+1FB00-U+1FBFF, where U+1FBF1 maps to "1").
 */
// prettier-ignore
const WEB_EMOJI: [number, number][] = [
  [0x1f000, 0x1f02b], [0x1f030, 0x1f093], [0x1f0a0, 0x1f0ae], [0x1f0b1, 0x1f0bf],
  [0x1f0c1, 0x1f0cf], [0x1f0d1, 0x1f0f5], [0x1f170, 0x1f18f], [0x1f191, 0x1f1ad],
  [0x1f1e6, 0x1f1ff], [0x1f260, 0x1f265], [0x1f300, 0x1f6d7], [0x1f6dc, 0x1f6ec],
  [0x1f6f0, 0x1f6fc], [0x1f700, 0x1f776], [0x1f77b, 0x1f7d9], [0x1f7e0, 0x1f7eb],
  [0x1f7f0, 0x1f7f0], [0x1f800, 0x1f80b], [0x1f810, 0x1f847], [0x1f850, 0x1f859],
  [0x1f860, 0x1f887], [0x1f890, 0x1f8ad], [0x1f8b0, 0x1f8b1], [0x1f900, 0x1fa53],
  [0x1fa60, 0x1fa6d], [0x1fa70, 0x1fa7c], [0x1fa80, 0x1fa88], [0x1fa90, 0x1fabd],
  [0x1fabf, 0x1fac5], [0x1face, 0x1fadb], [0x1fae0, 0x1fae8], [0x1faf0, 0x1faf8]
];

const HEX_ID_PATTERN = /^[0-9a-f]{64}$/;
/** A lookup proof is under a kilobyte for millions of names. */
const PROOF_PATTERN = /^(?:[0-9a-f]{2}){1,4096}$/;
/**
 * The registrar's R5: an `AvlTree` of 32-byte keys (blake2b256 of the name) and 32-byte values
 * (the record NFT id), allowing inserts and updates, and its 33-byte digest.
 */
const DIRECTORY_PATTERN = /^64([0-9a-f]{66})03200120$/;
const DIRECTORY_CONFIG = { keyLength: 32, valueLengthOpt: 32 };
const SIGMA_PROP_P2PK_PREFIX = "08cd";
const UNRESOLVED_STATUSES = ["not_registered", "expired", "invalid"] as const;

export type UnresolvedNameStatus = (typeof UNRESOLVED_STATUSES)[number];

export type ResolvedName = {
  name: string;
  address: string;
  /** The name's record box the address was read from. */
  recordBoxId: string;
  expiryHeight: number;
  /** Chain height the record was checked at. */
  height: number;
};

export type NameResolution =
  ({ status: "resolved" } & ResolvedName) | { status: UnresolvedNameStatus; name: string };

/**
 * The name could not be checked: the service or the chain could not be read (`unavailable`),
 * or their answers do not agree (`unverified`). Never treat it as "not registered".
 */
export class NameLookupError extends Error {
  constructor(
    readonly reason: "unavailable" | "unverified",
    message: string
  ) {
    super(message);
    this.name = "NameLookupError";
  }
}

/**
 * The resolver's answer, `200` for a name that resolves and `404` otherwise. Its `status` is only
 * a hint: the directory proof and the record box decide.
 */
type ApiAnswer = {
  name: string;
  status: "resolved" | UnresolvedNameStatus;
  registry: string;
  /** The registrar box `proof` is against. */
  registrarBoxId: string;
  /** AVL lookup proof of the name in the registrar's directory, in hex. */
  proof: string;
  /** The box holding the name's record NFT, for a name in the directory. */
  recordBoxId?: string | null;
};

/** A box a tx can spend now; `inclusionHeight` is set once a block includes it. */
export type ChainBox = Box<string> & { inclusionHeight?: number };

type NameServiceOptions = {
  /** The resolver's root; the one in settings by default. */
  baseUrl?: string;
  fetch?: (url: string) => Promise<Response>;
  /** `undefined` if the box is spent or unknown. */
  getBox?: (boxId: string) => Promise<ChainBox | undefined>;
  getHeight?: () => Promise<number | undefined>;
  registry?: NameRegistry;
};

/**
 * Trimmed and lowercased, without emoji variation selectors (U+FE0E, U+FE0F): keyboards add them
 * to some emoji, and the name is the same without them.
 */
export function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(VARIATION_SELECTORS, "");
}

/**
 * Whether the input is meant as a name rather than an address. Names are mainnet only, and only
 * names with a DNS form of their own are used: not a label that is already a DNS form (`xn--`),
 * not emoji that map to other text, and not one whose DNS label is over 63 characters. Other
 * names can exist on chain, but Mew Names doesn't sell them, and the same web address would
 * stand for two names.
 */
export function isName(value?: string | null): value is string {
  if (!MAINNET || !value) return false;

  const label = NAME_PATTERN.exec(normalizeName(value))?.[1];
  if (!label || label.startsWith("xn--")) return false;

  const emoji = [...label].filter((character) => character.length > 1);
  if (!emoji.length) return true;
  if (!emoji.every((character) => isWebEmoji(character.codePointAt(0)!))) return false;

  return `xn--${punycode(label)}`.length <= MAX_DNS_LABEL_LENGTH;
}

export function createNameService(options: NameServiceOptions = {}) {
  const fetchImpl = options.fetch ?? ((url: string) => fetch(url));
  const readBox = options.getBox ?? getBox;
  const readHeight = options.getHeight ?? getHeight;
  const registry = options.registry ?? NAME_REGISTRY;

  async function resolverUrl(): Promise<string> {
    const url = options.baseUrl ?? (await getSettings()).nameServiceUrl;
    return url.replace(/\/+$/, "");
  }

  async function query(name: string): Promise<ApiAnswer> {
    let response: Response;
    let body: unknown;
    try {
      const url = `${await resolverUrl()}/v1/resolve?${new URLSearchParams({ name })}`;
      response = await fetchImpl(url);
      body = await response.json().catch(() => undefined);
    } catch (e) {
      throw new NameLookupError("unavailable", `Name service unreachable: ${String(e)}`);
    }

    const status = response.ok ? "resolved" : (body as { status?: unknown } | undefined)?.status;
    if (!response.ok && (response.status !== 404 || !isUnresolvedStatus(status))) {
      throw new NameLookupError("unavailable", `Name service answered ${response.status}`);
    }

    const answer = { ...(body as object), status };
    if (!isApiAnswer(answer) || answer.name !== name) {
      throw new NameLookupError("unverified", "Unexpected name service answer");
    }

    return answer;
  }

  /**
   * The record NFT the registrar issued for the name, `null` if it issued none: the registrar
   * box holds the registry NFT, and the proof shows what its directory, an AVL tree of every
   * name the registrar issued, holds for the name. `undefined` if any of that doesn't check out.
   */
  function issuedNft(registrar: ChainBox, answer: ApiAnswer): string | null | undefined {
    if (treeHash(registrar.ergoTree) !== registry.registrarTreeHash) return;
    if (!holdsOnly(registrar.assets, registry.registryNftId)) return;

    const registers = (registrar.additionalRegisters ?? {}) as Record<string, string | undefined>;
    const digest = DIRECTORY_PATTERN.exec(registers.R5?.toLowerCase() ?? "")?.[1];
    if (!digest) return;

    try {
      const key = blake2b256(utf8.decode(answer.name));
      const found = verifyAvlLookup(
        hex.decode(digest),
        hex.decode(answer.proof),
        DIRECTORY_CONFIG,
        key
      );
      if (!found) return;
      return found.value ? hex.encode(found.value) : null;
    } catch {
      return;
    }
  }

  async function verify(answer: ApiAnswer): Promise<NameResolution> {
    if (answer.registry !== registry.id) {
      throw new NameLookupError("unverified", `Unknown registry ${answer.registry}`);
    }

    let registrar: ChainBox | undefined;
    let box: ChainBox | undefined;
    let height: number | undefined;
    try {
      [registrar, box, height] = await Promise.all([
        readBox(answer.registrarBoxId),
        answer.recordBoxId ? readBox(answer.recordBoxId) : undefined,
        readHeight()
      ]);
    } catch (e) {
      throw new NameLookupError("unavailable", `Chain unreachable: ${String(e)}`);
    }
    if (height === undefined) throw new NameLookupError("unavailable", "Chain height unknown");

    // a block may have spent a box since the service read the chain, so try again later
    const changed = (): never => {
      throw new NameLookupError("unavailable", "Name record changed since the service read it");
    };
    const fail = (why: string): never => {
      throw new NameLookupError("unverified", `Name record mismatch: ${why}`);
    };

    if (registrar?.inclusionHeight === undefined) return changed();
    const tokenId = issuedNft(registrar, answer);
    if (tokenId === undefined) return fail("registrar directory");
    if (tokenId === null) return { status: "not_registered", name: answer.name };

    if (!answer.recordBoxId) return fail("record box unknown");
    if (box?.inclusionHeight === undefined) return changed();
    // the registrar makes the NFT the only one of its kind, so the box holding it is the record
    if (treeHash(box.ergoTree) !== registry.recordTreeHash) fail("contract");
    if (!holdsOnly(box.assets, tokenId)) fail("assets");

    const registers = (box.additionalRegisters ?? {}) as Record<string, string | undefined>;
    if (decodeBytes(registers.R7) !== hex.encode(utf8.decode(answer.name))) fail("name");
    const address = decodeP2PKAddress(registers.R5) ?? fail("address");
    const expiryHeight = decodeNumber(registers.R6);
    if (!Number.isSafeInteger(expiryHeight)) fail("expiry");

    if (expiryHeight <= height) return { status: "expired", name: answer.name };
    if (expiryHeight > box.creationHeight + registry.maxExpiryAhead) {
      return { status: "invalid", name: answer.name };
    }

    return {
      status: "resolved",
      name: answer.name,
      address,
      recordBoxId: box.boxId,
      expiryHeight,
      height
    };
  }

  return {
    /**
     * Resolves a name to the address payments should go to. Throws `NameLookupError` when the
     * name cannot be checked.
     */
    async resolve(input: string): Promise<NameResolution> {
      if (!isName(input)) throw new Error(`Not a name: ${input}`);

      return verify(await query(normalizeName(input)));
    }
  };
}

export const nameService = createNameService();

function isUnresolvedStatus(status: unknown): status is UnresolvedNameStatus {
  return UNRESOLVED_STATUSES.includes(status as UnresolvedNameStatus);
}

function isApiAnswer(body: unknown): body is ApiAnswer {
  const b = body as Partial<ApiAnswer>;
  return (
    typeof b.name === "string" &&
    typeof b.registry === "string" &&
    typeof b.registrarBoxId === "string" &&
    HEX_ID_PATTERN.test(b.registrarBoxId) &&
    typeof b.proof === "string" &&
    PROOF_PATTERN.test(b.proof) &&
    (b.recordBoxId == null ||
      (typeof b.recordBoxId === "string" && HEX_ID_PATTERN.test(b.recordBoxId)))
  );
}

/** Whether a box holds exactly one unit of `tokenId` and no other token. */
function holdsOnly(assets: { tokenId: string; amount: unknown }[], tokenId: string): boolean {
  return assets.length === 1 && assets[0].tokenId === tokenId && String(assets[0].amount) === "1";
}

function isWebEmoji(codePoint: number): boolean {
  return WEB_EMOJI.some(([low, high]) => codePoint >= low && codePoint <= high);
}

function treeHash(ergoTree: string): string {
  return hex.encode(sha256(hex.decode(ergoTree)));
}

/** Hex of a `Coll[Byte]` register's bytes. */
function decodeBytes(serialized?: string): string | undefined {
  const data = safeSigmaDecode<Uint8Array>(serialized)?.data;
  return data instanceof Uint8Array ? hex.encode(data) : undefined;
}

function decodeNumber(serialized?: string): number {
  const data = safeSigmaDecode<number | bigint>(serialized)?.data;
  return typeof data === "bigint" || typeof data === "number" ? Number(data) : Number.NaN;
}

function decodeP2PKAddress(serialized?: string): string | undefined {
  if (!serialized?.startsWith(SIGMA_PROP_P2PK_PREFIX) || serialized.length !== 70) return;

  try {
    return addressFromPk(serialized.slice(SIGMA_PROP_P2PK_PREFIX.length));
  } catch {
    return;
  }
}
