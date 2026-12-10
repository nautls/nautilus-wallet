import { describe, expect, it, vi } from "vitest";
import { bn } from "@/common/bigNumber";
import { useFormat } from "./useFormat";

let locale = "en-US";
vi.mock("@/i18n", () => ({ getLocale: () => locale }));

const { number, asset } = useFormat();
const NNBSP = " ";
const NBSP = " ";

function inLocale<T>(l: string, fn: () => T): T {
  const previous = locale;
  locale = l;
  try {
    return fn();
  } finally {
    locale = previous;
  }
}

describe("number formatting", () => {
  it("keeps full precision with the locale's separators", () => {
    const value = bn("1234.123456789012345678");

    expect(inLocale("en-US", () => number.decimal(value))).toBe("1,234.123456789012345678");
    expect(inLocale("de-DE", () => number.decimal(value))).toBe("1.234,123456789012345678");
    expect(inLocale("fr-FR", () => number.decimal(value))).toBe(`1${NNBSP}234,123456789012345678`);
  });

  it("rounds to the given decimal places", () => {
    expect(inLocale("en-US", () => number.decimal(bn("4200.456"), 2))).toBe("4,200.46");
    expect(inLocale("pt-BR", () => number.decimal(bn("4200.456"), 2))).toBe("4.200,46");
    expect(inLocale("de-DE", () => number.decimal(bn("0.001234"), 2))).toBe("0,0012");
  });

  it("shortens large amounts in the locale's words", () => {
    expect(inLocale("en-US", () => number.decimal(bn(1_250_000)))).toBe("1.25M");
    expect(inLocale("de-DE", () => number.decimal(bn(1_250_000)))).toBe(`1,25${NBSP}Mio.`);
  });

  it("follows the UI locale when it changes", () => {
    expect(inLocale("en-US", () => number.percent(0.125))).toBe("12.5%");
    expect(inLocale("de-DE", () => number.percent(0.125))).toBe(`12,5${NBSP}%`);
  });

  it("falls back to en-US for locales Intl doesn't know", () => {
    expect(inLocale("xx-XX", () => number.decimal(bn("1234.5")))).toBe("1,234.5");
  });
});

describe("currency formatting", () => {
  const amount = bn("3588.54");

  it("places the symbol the way each locale does", () => {
    expect(inLocale("en-US", () => number.currency(amount, "usd", 2))).toBe("$3,588.54");
    expect(inLocale("de-DE", () => number.currency(amount, "eur", 2))).toBe(`3.588,54${NBSP}€`);
    expect(inLocale("pt-BR", () => number.currency(amount, "brl", 2))).toBe(`R$${NBSP}3.588,54`);
    expect(inLocale("zh-CN", () => number.currency(amount, "usd", 2))).toBe("US$3,588.54");
  });

  it("uses our own symbol for coins Intl has none for", () => {
    expect(inLocale("en-US", () => number.currency(amount, "erg", 2))).toBe("Σ3,588.54");
    expect(inLocale("de-DE", () => number.currency(amount, "erg", 2))).toBe(`3.588,54${NBSP}Σ`);
  });

  it("keeps full precision when no decimals are given", () => {
    expect(inLocale("en-US", () => number.currency(bn("12.123456789"), "erg"))).toBe(
      "Σ12.123456789"
    );
  });

  it("places the symbol where the locale puts it", () => {
    expect(inLocale("en-US", () => number.currency(amount, "usd", 2))).toBe("$3,588.54");
    expect(inLocale("de-DE", () => number.currency(amount, "usd", 2))).toBe(`3.588,54${NBSP}$`);
  });

  it("keeps two decimals for zero and negative amounts", () => {
    expect(inLocale("en-US", () => number.currency(bn(0), "usd", 2))).toBe("$0.00");
    expect(inLocale("en-US", () => number.currency(bn(-5), "usd", 2))).toBe("-$5.00");
  });

  it("shows two significant digits for amounts under a cent", () => {
    expect(inLocale("en-US", () => number.currency(bn("0.001234"), "usd", 2))).toBe("$0.0012");
  });

  it("keeps the symbol around compact amounts", () => {
    expect(inLocale("de-DE", () => number.currency(bn(1_250_000), "eur", 2))).toBe(
      `1,25${NBSP}Mio.${NBSP}€`
    );
  });
});

describe("asset names", () => {
  const named = (name: string) => asset.name({ tokenId: "a".repeat(64), metadata: { name } }, 40);

  it("masks host names so they can't be followed", () => {
    expect(named("GoToScamSite.com")).toBe("Go•••.com");
    expect(named("Claim at https://www.free-erg.io now")).toBe("Claim at fr•••.io now");
    expect(named("airdrop.ergo-rewards.net")).toBe("ai•••.net");
    expect(named("x.com")).toBe("x•••.com");
  });

  it("leaves names that only look like hosts alone", () => {
    for (const name of [
      "SigUSD",
      "v1.0",
      "1.5x Long",
      "e.g. Token",
      "Dr. Who",
      "Token.V2",
      "nemo.erg"
    ]) {
      expect(named(name)).toBe(name);
    }
  });

  it("redacts before shortening, so truncation can't keep the host", () => {
    const name = asset.name({ tokenId: "b", metadata: { name: "Visit VeryLongScam.com" } }, 12);
    expect(name).not.toMatch(/LongScam/);
    expect(name.length).toBeLessThanOrEqual(12);
  });
});
