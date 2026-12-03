import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchNameService,
  findConflict,
  findNameServices,
  NameService,
  resolveName
} from "./nameService";

const ORIGIN = "https://names.test";
const ADDRESS = "9hoMQn9KqARhFHkgn3ua1rzDfrXDFife5iBFFa3pzYwgKVhvXBT";
const TESTNET_ADDRESS = "3WytVzYY8HpdHXW3XzNCJoNnCd4xZx4JF9gGCX7ZgecLBcebUJKM";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => void vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const reply = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

const service = (patch: Partial<NameService> = {}): NameService => ({
  origin: ORIGIN,
  name: "Test Names",
  version: 1,
  kind: "suffix",
  affixes: [".erg"],
  ...patch
});

const manifest = (patch: Record<string, unknown> = {}) => ({
  versions: [1],
  network: "mainnet",
  name: "Test Names",
  capabilities: { resolution: { suffixes: [".erg"] } },
  ...patch
});

const claims = (resolution: unknown) => manifest({ capabilities: { resolution } });

describe("fetchNameService", () => {
  it("should read the manifest from the origin of the URL", async () => {
    reply(
      manifest({
        extra: 1,
        versions: [1, 2],
        capabilities: { lookup: {}, resolution: { suffixes: [".erg"] } }
      })
    );

    expect(await fetchNameService(`${ORIGIN}/some/path?q=1`)).toEqual(service());
    expect(String(fetchMock.mock.calls[0][0])).toBe(`${ORIGIN}/.well-known/enrs`);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "error", credentials: "omit" });
  });

  it("should refuse origins without https, loopback included, before any request", async () => {
    for (const url of ["http://names.test", "http://localhost:3000", "ftp://names.test"]) {
      await expect(fetchNameService(url)).rejects.toMatchObject({ code: "insecure" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["another network", manifest({ network: "testnet" }), "network"],
    ["no common version", manifest({ versions: [2] }), "version"],
    ["no name", manifest({ name: " " }), "malformed"],
    ["a non-object", [], "malformed"],
    ["no capabilities", manifest({ capabilities: undefined }), "claims"],
    ["both kinds of claims", claims({ prefixes: ["$"], suffixes: [".erg"] }), "claims"],
    ["neither kind of claims", claims({}), "claims"],
    ["no claims", claims({ prefixes: [] }), "claims"],
    ["an empty claim", claims({ prefixes: ["$", ""] }), "claims"],
    ["a Base58 claim", claims({ suffixes: ["erg"] }), "claims"],
    ["a non-text claim", claims({ prefixes: [1] }), "claims"]
  ])("should refuse a manifest with %s", async (_, body, code) => {
    reply(body);
    await expect(fetchNameService(ORIGIN)).rejects.toMatchObject({ code });
  });

  // claims ignore case, so these would match `i`, `o`, `L` and `k`, or a zero typed for an `o`
  it.each(["I", "O", "l", "0", "\u212A", "0x"])("should refuse to claim %j", async (affix) => {
    for (const kind of ["prefixes", "suffixes"]) {
      reply(claims({ [kind]: ["$", affix] }));
      await expect(fetchNameService(ORIGIN)).rejects.toMatchObject({ code: "claims" });
    }
  });

  it.each(["$", "@", "#", ".erg", ".ERGO", "erg:"])("should accept to claim %j", async (affix) => {
    reply(claims({ suffixes: [affix] }));
    expect((await fetchNameService(ORIGIN)).affixes).toEqual([affix]);
  });

  it("should tell an unreachable service from a malformed manifest", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(fetchNameService(ORIGIN)).rejects.toMatchObject({ code: "unreachable" });

    reply({}, 500);
    await expect(fetchNameService(ORIGIN)).rejects.toMatchObject({ code: "unreachable" });

    fetchMock.mockResolvedValueOnce(new Response("<html>"));
    await expect(fetchNameService(ORIGIN)).rejects.toMatchObject({ code: "malformed" });
  });
});

describe("findNameServices", () => {
  const dollar = service({ origin: "https://dollar.test", kind: "prefix", affixes: ["$"] });

  it("should route a name to every service that claims it, whatever its case", () => {
    const services = [service(), dollar];
    expect(findNameServices("bob.erg", services)).toEqual([service()]);
    expect(findNameServices("BOB.ERG", services)).toEqual([service()]);
    expect(findNameServices("$bob", services)).toEqual([dollar]);
    expect(findNameServices("$bob.erg", services)).toEqual(services);
    expect(findNameServices("bob", services)).toEqual([]);
    expect(findNameServices("", services)).toEqual([]);
  });

  it("should never route an address, of any network", () => {
    const greedy = [service({ kind: "prefix", affixes: ["9", "3"] })];
    expect(findNameServices("9bob", greedy)).toHaveLength(1);
    expect(findNameServices(ADDRESS, greedy)).toEqual([]);
    expect(findNameServices(TESTNET_ADDRESS, greedy)).toEqual([]);
  });
});

describe("mistyped addresses", () => {
  it("should not be routed to any service that can be enabled", async () => {
    const typos = ["i", "I", "o", "O", "l", "L", "0", "k"].map((c) => ADDRESS.slice(0, -1) + c);
    const affixes = ["$", "@", "#", ".", ".erg", "-"];
    reply(claims({ suffixes: affixes }));
    const suffix = await fetchNameService(ORIGIN);
    reply(claims({ prefixes: affixes }));
    const prefix = await fetchNameService(ORIGIN);

    for (const typo of typos) expect(findNameServices(typo, [suffix, prefix])).toEqual([]);
  });
});

describe("findConflict", () => {
  const other = (kind: NameService["kind"], ...affixes: string[]) =>
    service({ origin: "https://other.test", kind, affixes });

  it("should find overlapping claims of the same kind", () => {
    expect(findConflict(other("suffix", ".x.erg"), [service()])).toEqual(service());
    expect(findConflict(other("suffix", ".ERG"), [service()])).toEqual(service());

    const dollars = service({ kind: "prefix", affixes: ["$$"] });
    expect(findConflict(other("prefix", "@", "$"), [dollars])).toEqual(dollars);
  });

  it("should allow distinct claims, the other kind and the service itself", () => {
    expect(findConflict(other("suffix", ".ergo"), [service()])).toBeUndefined();
    expect(findConflict(other("prefix", ".erg"), [service()])).toBeUndefined();
    expect(findConflict(service(), [service()])).toBeUndefined();
  });
});

describe("resolveName", () => {
  it("should send the name as entered and keep the canonical one", async () => {
    reply({ name: "a&b.erg", address: ADDRESS });

    expect(await resolveName(service(), "A&B.ERG")).toEqual({
      entered: "A&B.ERG",
      name: "a&b.erg",
      address: ADDRESS,
      service: { name: "Test Names", origin: ORIGIN }
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${ORIGIN}/v1/names/resolve?name=A%26B.ERG`);
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", credentials: "omit" });
  });

  it.each([
    ["an invalid address", { name: "bob.erg", address: "9abc" }],
    ["an address of another network", { name: "bob.erg", address: TESTNET_ADDRESS }],
    ["a name outside its claims", { name: "bob.other", address: ADDRESS }],
    ["no name", { address: ADDRESS }],
    ["no body", null]
  ])("should discard an answer with %s", async (_, body) => {
    reply(body);
    await expect(resolveName(service(), "bob.erg")).rejects.toMatchObject({ code: "failed" });
  });

  it.each([
    [400, "invalid_name", "invalid_name"],
    [404, "not_registered", "not_registered"],
    [409, "unresolvable", "unresolvable"],
    [410, "expired", "expired"],
    [429, "rate_limited", "rate_limited"],
    [503, "unavailable", "unavailable"],
    [500, "internal_error", "failed"],
    [418, "made_up", "failed"]
  ])("should map a %i %s error to %s", async (status, code, expected) => {
    reply({ error: { code } }, status);
    await expect(resolveName(service(), "bob.erg")).rejects.toMatchObject({ code: expected });
  });

  it("should not resolve from an error response that holds an address", async () => {
    reply({ name: "bob.erg", address: ADDRESS }, 500);
    await expect(resolveName(service(), "bob.erg")).rejects.toMatchObject({ code: "failed" });
  });

  it("should fail on network errors", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(resolveName(service(), "bob.erg")).rejects.toMatchObject({ code: "failed" });
  });
});
