export type DatePeriod = "today" | "yesterday" | "lastDays" | "month";

/**
 * The period a date falls in, by local calendar days. `lastDays` spans 7 days including today, so
 * that no weekday repeats in it.
 */
export function datePeriod(date: Date, now: Date): DatePeriod {
  if (date >= daysBefore(now, 0)) return "today";
  if (date >= daysBefore(now, 1)) return "yesterday";
  if (date >= daysBefore(now, 6)) return "lastDays";
  return "month";
}

/** Local midnight, by calendar day since days aren't all 24 hours long. */
function daysBefore(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days);
}
