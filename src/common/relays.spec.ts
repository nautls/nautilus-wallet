import { describe, expect, it, vi } from "vitest";
import { isHttpUrl, isListedRelay, matchesRelay, sameRelay } from "./relays";

vi.mock("@/constants/settings", () => ({ KNOWN_RELAYS: ["https://known.relay"] }));

describe("sameRelay", () => {
  it("should ignore host case, default ports, trailing slashes and whitespace", () => {
    expect(sameRelay("https://relay.test", " https://Relay.TEST:443/ ")).toBe(true);
    expect(sameRelay("http://relay.test", "http://relay.test:80")).toBe(true);
  });

  it("should tell different relays apart", () => {
    expect(sameRelay("https://relay.test", "http://relay.test")).toBe(false);
    expect(sameRelay("https://relay.test", "https://relay.test:8443")).toBe(false);
    expect(sameRelay("https://relay.test/a", "https://relay.test/b")).toBe(false);
  });
});

describe("isListedRelay", () => {
  it("should look in the known and custom relays", () => {
    expect(isListedRelay("https://known.relay/", [])).toBe(true);
    expect(isListedRelay("https://Own.relay", ["https://own.relay"])).toBe(true);
    expect(isListedRelay("https://other.relay", ["https://own.relay"])).toBe(false);
  });
});

describe("matchesRelay", () => {
  it("should match partial and full URLs", () => {
    expect(matchesRelay("https://relay.test", "")).toBe(true);
    expect(matchesRelay("https://relay.test", "RELAY")).toBe(true);
    expect(matchesRelay("https://relay.test", "https://relay.test/")).toBe(true);
    expect(matchesRelay("https://relay.test", "other")).toBe(false);
  });
});

describe("isHttpUrl", () => {
  it("should accept only http and https URLs", () => {
    expect(isHttpUrl("https://relay.test")).toBe(true);
    expect(isHttpUrl("http://relay.test")).toBe(true);
    expect(isHttpUrl("ftp://relay.test")).toBe(false);
    expect(isHttpUrl("relay.test")).toBe(false);
  });
});
