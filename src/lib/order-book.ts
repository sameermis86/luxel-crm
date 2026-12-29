import { z } from "zod";
import { addDaysToDate } from "./dates";

/**
 * The master order list lives in OneDrive (the "Luxel Orders" workbook, sheet "Orders 2026", raw rows; never the pivots).
 * A scheduled session reads the newest file and posts its rows here; each sync replaces the whole set.
 */
export const ORDER_BOOK_MAX_ROWS = 5000;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.number().finite().min(-10_000_000).max(10_000_000);
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const orderBookRowSchema = z.object({
  row: z.number().int().min(0).max(100_000),
  invoiceType: text(40),
  invoiceNumber: text(40),
  bookedOn: isoDate.nullish().transform((v) => v ?? null),
  venue: text(200),
  eventDate: isoDate,
  client: text(200),
  total: amount,
  net: amount.nullish().transform((v) => v ?? null),
  balance: amount.nullish().transform((v) => v ?? null),
  status: text(60),
  deposit: amount.nullish().transform((v) => v ?? null),
  finalPayment: amount.nullish().transform((v) => v ?? null),
  paymentMethod: text(40),
});
export type OrderBookInput = z.infer<typeof orderBookRowSchema>;

export const orderBookSyncSchema = z
  .object({
    sourceFile: z.string().trim().min(1).max(300),
    sourceModifiedAt: z.string().datetime({ offset: true }).nullish().transform((v) => v ?? null),
    skipped: z.number().int().min(0).max(100_000).default(0),
    rows: z.array(orderBookRowSchema).min(1).max(ORDER_BOOK_MAX_ROWS),
  })
  .strict();
export type OrderBookSync = z.infer<typeof orderBookSyncSchema>;

export interface BookingTotals { events: number; total: number; net: number; balance: number }
const zero = (): BookingTotals => ({ events: 0, total: 0, net: 0, balance: 0 });
const add = (t: BookingTotals, r: { total: number; net: number | null; balance: number | null }) => {
  t.events += 1;
  t.total += r.total;
  t.net += r.net ?? 0;
  t.balance += r.balance ?? 0;
};
const round = (t: BookingTotals): BookingTotals => ({ events: t.events, total: Math.round(t.total * 100) / 100, net: Math.round(t.net * 100) / 100, balance: Math.round(t.balance * 100) / 100 });

type Row = { eventDate: string; total: number; net: number | null; balance: number | null };

/** Totals by event year, oldest first. */
export function bookingsByYear(rows: Row[]): { year: number; totals: BookingTotals }[] {
  const m = new Map<number, BookingTotals>();
  for (const r of rows) {
    const y = Number(r.eventDate.slice(0, 4));
    if (!m.has(y)) m.set(y, zero());
    add(m.get(y)!, r);
  }
  return [...m.entries()].sort(([a], [b]) => a - b).map(([year, t]) => ({ year, totals: round(t) }));
}

/** Twelve months of one event year (empty months included, so the table always has 12 rows). */
export function bookingsByMonth(rows: Row[], year: number): { month: number; totals: BookingTotals }[] {
  const months = Array.from({ length: 12 }, zero);
  for (const r of rows) if (Number(r.eventDate.slice(0, 4)) === year) add(months[Number(r.eventDate.slice(5, 7)) - 1], r);
  return months.map((t, i) => ({ month: i + 1, totals: round(t) }));
}

/* ------------------------------ leadership stats ------------------------------ */

export type StatRow = { eventDate: string; bookedOn: string | null; total: number; balance: number | null; venue: string | null };

const ym = (d: string) => d.slice(0, 7);
const addMonths = (yyyymm: string, n: number) => {
  const [y, m] = yyyymm.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86_400_000);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const r0 = (n: number) => Math.round(n);

/**
 * Booking pace: value and count of bookings signed per month (by booked date), the last `months` months up to `today`'s month,
 * plus a trailing three-month average, the annual run rate it implies, and year to date against the same days last year.
 */
export function bookingPace(rows: StatRow[], today: string, months = 12) {
  const end = ym(today);
  const series = Array.from({ length: months }, (_, i) => addMonths(end, i - months + 1)).map((m) => ({ month: m, count: 0, value: 0 }));
  const idx = new Map(series.map((s, i) => [s.month, i]));
  let ytd = { count: 0, value: 0 }, lastYtd = { count: 0, value: 0 };
  const y = today.slice(0, 4), ly = String(Number(y) - 1), sameDayLy = `${ly}${today.slice(4)}`;
  for (const r of rows) {
    if (!r.bookedOn || r.bookedOn > today) continue;
    const i = idx.get(ym(r.bookedOn));
    if (i !== undefined) { series[i].count++; series[i].value += r.total; }
    if (r.bookedOn.startsWith(y)) { ytd.count++; ytd.value += r.total; }
    if (r.bookedOn.startsWith(ly) && r.bookedOn <= sameDayLy) { lastYtd.count++; lastYtd.value += r.total; }
  }
  // the current month is partial: the trailing average uses the three full months before it
  const full = series.slice(-4, -1);
  const t3 = full.reduce((s, m) => s + m.value, 0) / Math.max(1, full.length);
  const t3count = full.reduce((s, m) => s + m.count, 0) / Math.max(1, full.length);
  const t12 = series.slice(-13, -1).reduce((s, m) => s + m.value, 0);
  return {
    series: series.map((s) => ({ ...s, value: r0(s.value) })),
    trailing3: { value: r0(t3), count: Math.round(t3count * 10) / 10 },
    runRate: r0(t3 * 12),
    last12: r0(t12),
    ytd: { count: ytd.count, value: r0(ytd.value) },
    lastYtd: { count: lastYtd.count, value: r0(lastYtd.value) },
    ytdChange: lastYtd.value ? (ytd.value - lastYtd.value) / lastYtd.value : null,
    hasLastYear: rows.some((r) => r.bookedOn?.startsWith(ly)),
  };
}

/** How far ahead clients book (booked date to event date), and booking size. Bookings signed in the last 12 months. */
export function bookingShape(rows: StatRow[], today: string) {
  const since = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const recent = rows.filter((r) => r.bookedOn && r.bookedOn > since && r.bookedOn <= today);
  const leads = recent.map((r) => daysBetween(r.bookedOn!, r.eventDate)).filter((d) => d >= 0);
  const values = recent.map((r) => r.total);
  return {
    n: recent.length,
    medianLeadDays: median(leads),
    over6Months: leads.length ? leads.filter((d) => d > 182).length / leads.length : null,
    under60Days: leads.length ? leads.filter((d) => d < 60).length / leads.length : null,
    avgValue: values.length ? r0(values.reduce((a, b) => a + b, 0) / values.length) : null,
    medianValue: median(values) === null ? null : r0(median(values)!),
  };
}

/** Events already on the books from today forward: next 90 / 180 / 365 days. */
export function forwardBook(rows: StatRow[], today: string) {
  const win = (days: number) => {
    const xs = rows.filter((r) => { const d = daysBetween(today, r.eventDate); return d >= 0 && d < days; });
    return { days, events: xs.length, value: r0(xs.reduce((s, r) => s + r.total, 0)), balance: r0(xs.reduce((s, r) => s + (r.balance ?? 0), 0)) };
  };
  return [win(90), win(180), win(365)];
}

/** Balances still owed, by the month of the event (when the final payment falls due), for the next `months` months. */
export function cashDue(rows: StatRow[], today: string, months = 6) {
  const start = ym(today);
  const out = Array.from({ length: months }, (_, i) => ({ month: addMonths(start, i), events: 0, balance: 0 }));
  const idx = new Map(out.map((o, i) => [o.month, i]));
  for (const r of rows) {
    if (r.eventDate < today || !r.balance) continue;
    const i = idx.get(ym(r.eventDate));
    if (i !== undefined) { out[i].events++; out[i].balance += r.balance; }
  }
  return out.map((o) => ({ ...o, balance: r0(o.balance) }));
}

/** Capacity: the busiest upcoming dates (two or more events), soonest first. */
export function busyDates(rows: StatRow[], today: string, limit = 8) {
  const m = new Map<string, { events: number; value: number }>();
  for (const r of rows) if (r.eventDate >= today) { const x = m.get(r.eventDate) ?? { events: 0, value: 0 }; x.events++; x.value += r.total; m.set(r.eventDate, x); }
  const busy = [...m.entries()].filter(([, x]) => x.events >= 2);
  return { daysWith2: busy.length, daysWith3: busy.filter(([, x]) => x.events >= 3).length, peak: Math.max(0, ...[...m.values()].map((x) => x.events)), dates: busy.sort(([a], [b]) => a.localeCompare(b)).slice(0, limit).map(([date, x]) => ({ date, events: x.events, value: r0(x.value) })) };
}

/**
 * Busy dates as short windows: each day with 2+ events plus the day before and after (a Saturday shows Fri, Sat, Sun),
 * windows that touch or overlap merged into one. Each window lists every day in it with its event count.
 */
export function busyWindows(rows: StatRow[], today: string, limit = 8) {
  const m = new Map<string, { events: number; value: number }>();
  for (const r of rows) if (r.eventDate >= today) { const x = m.get(r.eventDate) ?? { events: 0, value: 0 }; x.events++; x.value += r.total; m.set(r.eventDate, x); }
  const busy = [...m.entries()].filter(([, x]) => x.events >= 2).map(([d]) => d).sort();
  const spans: { start: string; end: string }[] = [];
  for (const d of busy) {
    const start = addDaysToDate(d, -1), end = addDaysToDate(d, 1);
    const last = spans[spans.length - 1];
    if (last && start <= addDaysToDate(last.end, 1)) last.end = end; // touching or overlapping: one window
    else spans.push({ start, end });
  }
  return spans.slice(0, limit).map(({ start, end }) => {
    const days: { date: string; events: number; busy: boolean }[] = [];
    let events = 0, value = 0;
    for (let d = start; d <= end; d = addDaysToDate(d, 1)) {
      const x = m.get(d);
      days.push({ date: d, events: x?.events ?? 0, busy: (x?.events ?? 0) >= 2 });
      events += x?.events ?? 0;
      value += x?.value ?? 0;
    }
    return { start, end, days, events, value: r0(value) };
  });
}

/** Where the business comes from: venues by booked value (upcoming events), with each one's share. */
export function topVenues(rows: StatRow[], today: string, limit = 6) {
  const m = new Map<string, { label: string; events: number; value: number }>();
  let all = 0;
  for (const r of rows) {
    if (r.eventDate < today) continue;
    // the sheet is typed by hand: "Paradise - Queen Victoria" and "Paradise- Queen Victoria" are the same hall
    const label = (r.venue ?? "").trim().replace(/\s*-\s*/g, " - ").replace(/\s+/g, " ") || "Venue not set";
    const k = label.toLowerCase();
    const x = m.get(k) ?? { label, events: 0, value: 0 }; x.events++; x.value += r.total; m.set(k, x); all += r.total;
  }
  return [...m.entries()].sort(([, a], [, b]) => b.value - a.value).slice(0, limit).map(([, x]) => ({ venue: x.label, events: x.events, value: r0(x.value), share: all ? x.value / all : 0 }));
}
