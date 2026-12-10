import { describe, expect, it } from "vitest";
import { DONATION_ADDRESS, SERVICE_FEE_ADDRESS } from "@/constants/ergo";
import { isDonation, useDonationCelebration } from "./useDonationCelebration";

describe("isDonation", () => {
  it("is true when any recipient is the donation address", () => {
    expect(isDonation([{ address: SERVICE_FEE_ADDRESS }, { address: DONATION_ADDRESS }])).toBe(
      true
    );
  });

  it("is false for other recipients and burns", () => {
    expect(isDonation([{ address: SERVICE_FEE_ADDRESS }])).toBe(false);
    expect(isDonation([{ address: "", burn: true }])).toBe(false);
    expect(isDonation([])).toBe(false);
  });
});

describe("useDonationCelebration", () => {
  it("counts every play, shared across callers", () => {
    const sender = useDonationCelebration();
    const stage = useDonationCelebration();
    const before = stage.plays.value;

    sender.play();
    sender.play();

    expect(stage.plays.value).toBe(before + 2);
  });
});
