import { describe, expect, it } from "vitest";
import { datePeriod } from "./datePeriod";

describe("datePeriod", () => {
  const now = new Date(2026, 11, 4, 15, 30);

  it.each([
    ["later than now", new Date(2026, 11, 4, 15, 35), "today"],
    ["today's first minute", new Date(2026, 11, 4, 0, 0), "today"],
    ["yesterday's last minute", new Date(2026, 11, 3, 23, 59), "yesterday"],
    ["yesterday's first minute", new Date(2026, 11, 3, 0, 0), "yesterday"],
    ["two days ago", new Date(2026, 11, 2, 23, 59), "lastDays"],
    ["six days ago, in the previous month", new Date(2026, 10, 28, 0, 0), "lastDays"],
    ["seven days ago", new Date(2026, 10, 27, 23, 59), "month"],
    ["the same day a year ago", new Date(2025, 11, 4, 15, 30), "month"]
  ])("places %s", (_, date, period) => {
    expect(datePeriod(date, now)).toBe(period);
  });

  it("crosses a year boundary", () => {
    const newYear = new Date(2027, 0, 1, 0, 5);
    expect(datePeriod(new Date(2026, 11, 31, 23, 59), newYear)).toBe("yesterday");
    expect(datePeriod(new Date(2026, 11, 26), newYear)).toBe("lastDays");
    expect(datePeriod(new Date(2026, 11, 25), newYear)).toBe("month");
  });
});
