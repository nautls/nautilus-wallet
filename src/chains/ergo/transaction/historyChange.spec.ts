import { describe, expect, it } from "vitest";
import { bn } from "@/common/bigNumber";
import { ERG_TOKEN_ID } from "@/constants/ergo";
import { type AssetChange, summarizeChanges } from "./historyChange";

const change = (tokenId: string, amount: number, value = 0) => ({
  tokenId,
  amount: bn(amount),
  value: bn(value)
});
const erg = (amount: number) => change(ERG_TOKEN_ID, amount, Math.abs(amount));
const summarize = (changes: AssetChange[]) => summarizeChanges(changes, bn(0.0011));

describe("summarizeChanges", () => {
  it("should tell ERG received from ERG sent, however little", () => {
    expect(summarize([erg(0.001)])).toMatchObject({ kind: "received", others: [] });
    expect(summarize([erg(-0.001)])).toMatchObject({ kind: "sent", others: [] });
  });

  it("should leave out the ERG a token's box carries", () => {
    const token = change("a", 5);
    const summary = summarize([erg(0.001), token]);
    expect(summary).toEqual({ kind: "received", main: token, others: [] });
  });

  it("should not take the fee of claiming a token as sent", () => {
    expect(summarize([erg(-0.0011), change("a", 5)]).kind).toBe("received");
  });

  it.each([
    ["bought", -0.0499, 333],
    ["sold", 0.0499, -333]
  ])("should count little ERG when tokens are %s with it", (_, ergs, tokens) => {
    expect(summarize([erg(ergs), change("a", tokens)])).toMatchObject({
      kind: "swapped",
      others: [{}]
    });
  });

  it("should lead with the asset received for another, without the fee", () => {
    const [sent, received] = [change("a", -70, 50), change("b", 3)];
    expect(summarize([erg(-0.01), sent, received])).toEqual({
      kind: "swapped",
      main: received,
      others: [sent]
    });
  });

  it("should list the other assets, most valuable first", () => {
    const summary = summarize([erg(-50), change("a", 70, 49), change("b", 1)]);
    expect(summary).toMatchObject({
      kind: "swapped",
      main: { tokenId: "a" },
      others: [{ tokenId: ERG_TOKEN_ID }, { tokenId: "b" }]
    });
  });

  it.each([
    ["sent", -1],
    ["received", 1]
  ])("should need more than 0.01 ERG %s for it to be a side of a swap", (_, sign) => {
    const kind = (ergs: number) => summarize([erg(sign * ergs), change("a", -sign * 100)]).kind;
    expect(kind(0.01)).toBe("mixed");
    expect(kind(0.0101)).toBe("swapped");
  });

  it("should take tokens traded for tokens as a swap, whatever ERG moves with them", () => {
    const tokens = [change("a", -70), change("b", 5)];
    for (const changes of [tokens, [erg(-0.002), ...tokens], [erg(0.002), ...tokens]]) {
      expect(summarize(changes).kind).toBe("swapped");
    }
  });

  it("should lead with the most valuable asset", () => {
    const summary = summarize([change("a", 1_000_000), change("b", 1, 3), erg(1)]);
    expect(summary).toMatchObject({
      kind: "received",
      main: { tokenId: "b" },
      others: [{ tokenId: ERG_TOKEN_ID }, { tokenId: "a" }]
    });
  });

  it("should have no main asset without a change", () => {
    expect(summarize([])).toEqual({ kind: "noChange", others: [] });
  });
});
