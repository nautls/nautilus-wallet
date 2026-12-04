import { describe, expect, it, vi } from "vitest";
import type { Settings } from "@/stores/appStore";
import { DEFAULT_SETTINGS } from "@/constants/settings";
import { mergeSettings } from "./settings";

vi.mock("webextension-polyfill", () => ({ storage: { local: {} } }));

const legacy = { graphQLServer: "https://gql.example", zeroConf: true } as Partial<Settings>;

describe("mergeSettings", () => {
  it("should drop legacy keys from the stored settings", () => {
    const merged = mergeSettings({ ...legacy, hideBalances: true }, DEFAULT_SETTINGS);

    expect(merged).not.toHaveProperty("graphQLServer");
    expect(merged).not.toHaveProperty("zeroConf");
    expect(merged.hideBalances).toBe(true);
    expect(merged.relayUrl).toBe(DEFAULT_SETTINGS.relayUrl);
    expect(merged.customRelays).toEqual([]);
  });

  // pages merge over settings preloaded by `getSettings`, which may still hold them
  it("should drop legacy keys from the defaults", () => {
    const merged = mergeSettings({}, { ...DEFAULT_SETTINGS, ...legacy } as Settings);
    expect(merged).not.toHaveProperty("graphQLServer");
  });

  it("should list a relay set before relays were listed", () => {
    const merged = mergeSettings({ relayUrl: "https://own.relay" }, DEFAULT_SETTINGS);
    expect(merged.customRelays).toEqual(["https://own.relay"]);
  });

  it("should not add the relay in use when it is already listed", () => {
    const known = mergeSettings({ relayUrl: DEFAULT_SETTINGS.relayUrl }, DEFAULT_SETTINGS);
    expect(known.customRelays).toEqual([]);

    const custom = mergeSettings(
      { relayUrl: "https://own.relay/", customRelays: ["https://own.relay"] },
      DEFAULT_SETTINGS
    );
    expect(custom.customRelays).toEqual(["https://own.relay"]);
  });

  it.each([
    "https://ipfs.io/ipfs/",
    "https://ipfs.io/ipfs",
    "https://ipfs.io",
    "https://dweb.link/ipfs/"
  ])("should replace the retired IPFS gateway %s", (ipfsGateway) => {
    const merged = mergeSettings({ ipfsGateway }, DEFAULT_SETTINGS);
    expect(merged.ipfsGateway).toBe("https://ipfs.orbitor.dev/ipfs/");
  });

  it.each(["https://own.gateway/ipfs/", "https://ipfs.io.example/ipfs/"])(
    "should keep the custom IPFS gateway %s",
    (ipfsGateway) => {
      expect(mergeSettings({ ipfsGateway }, DEFAULT_SETTINGS).ipfsGateway).toBe(ipfsGateway);
    }
  );
});
