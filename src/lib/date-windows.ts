import { addDaysToDate } from "./dates";

/**
 * Busy days as short windows: each with the day before and after (a Saturday shows Fri, Sat, Sun); windows that touch
 * or overlap merge into one. Used by Bookings "Busy dates ahead" and Home "Dates filling up".
 */
export function dayWindows(busyDays: string[], limit = 8): { start: string; end: string; days: string[] }[] {
  const spans: { start: string; end: string }[] = [];
  for (const d of [...new Set(busyDays)].sort()) {
    const start = addDaysToDate(d, -1), end = addDaysToDate(d, 1);
    const last = spans[spans.length - 1];
    if (last && start <= addDaysToDate(last.end, 1)) last.end = end;
    else spans.push({ start, end });
  }
  return spans.slice(0, limit).map(({ start, end }) => {
    const days: string[] = [];
    for (let d = start; d <= end; d = addDaysToDate(d, 1)) days.push(d);
    return { start, end, days };
  });
}
