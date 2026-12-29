import { describe, it, expect } from "vitest";
import { bookingsByMonth, bookingsByYear, orderBookSyncSchema } from "@/lib/order-book";

const r = (eventDate: string, total: number, net: number | null = null, balance: number | null = null) => ({ eventDate, total, net, balance });

describe("order book totals", () => {
  const rows = [r("2027-09-03", 1000, 885, 700), r("2027-09-17", 500.5, 443, 0), r("2027-01-23", 200), r("2028-06-02", 300, 265, 300)];
  it("sums by event year, oldest first", () => {
    expect(bookingsByYear(rows)).toEqual([
      { year: 2027, totals: { events: 3, total: 1700.5, net: 1328, balance: 700 } },
      { year: 2028, totals: { events: 1, total: 300, net: 265, balance: 300 } },
    ]);
  });
  it("always returns twelve months for the chosen year", () => {
    const m = bookingsByMonth(rows, 2027);
    expect(m).toHaveLength(12);
    expect(m[8].totals).toEqual({ events: 2, total: 1500.5, net: 1328, balance: 700 });
    expect(m[0].totals.events).toBe(1);
    expect(m[5].totals.events).toBe(0);
  });
});

describe("order book sync payload", () => {
  const row = { row: 2, invoiceType: "Invoice", invoiceNumber: "747", bookedOn: "2025-12-03", venue: "Venue", eventDate: "2026-01-03", client: "Client", total: 5514.4, net: 4880, balance: 0, status: "Complete" };
  it("accepts the converter's output", () => {
    expect(orderBookSyncSchema.safeParse({ sourceFile: "NEW_Luxel Orders 2026.xlsx", skipped: 3, rows: [row] }).success).toBe(true);
  });
  it("rejects bad dates, empty lists and unknown fields", () => {
    expect(orderBookSyncSchema.safeParse({ sourceFile: "x", rows: [{ ...row, eventDate: "3/1/2026" }] }).success).toBe(false);
    expect(orderBookSyncSchema.safeParse({ sourceFile: "x", rows: [] }).success).toBe(false);
    expect(orderBookSyncSchema.safeParse({ sourceFile: "x", rows: [row], extra: 1 }).success).toBe(false);
  });
});

import { bookingPace, bookingShape, busyDates, cashDue, forwardBook, topVenues } from "@/lib/order-book";

describe("leadership stats", () => {
  const today = "2026-12-26";
  const s = (bookedOn: string, eventDate: string, total: number, balance = 0, venue: string | null = "Paradise") => ({ bookedOn, eventDate, total, balance, venue });
  const rows = [
    s("2026-09-10", "2027-09-03", 3000, 2000), s("2026-10-05", "2027-10-02", 6000, 4000, "Venetian"), s("2026-11-20", "2027-01-23", 3000, 3000),
    s("2026-11-25", "2027-01-23", 1000, 500, null), s("2026-12-02", "2027-03-27", 2000, 1000), s("2025-12-01", "2026-06-01", 5000), s("2025-12-30", "2026-07-01", 9000),
  ];
  it("pace: monthly series, trailing three full months, run rate, YTD vs same days last year", () => {
    const p = bookingPace(rows, today);
    expect(p.series).toHaveLength(12);
    expect(p.series.at(-1)).toEqual({ month: "2026-12", count: 1, value: 2000 });
    expect(p.trailing3).toEqual({ value: Math.round((3000 + 6000 + 4000) / 3), count: 1.3 });
    expect(p.runRate).toBe(Math.round(((3000 + 6000 + 4000) / 3) * 12));
    expect(p.ytd).toEqual({ count: 5, value: 15000 });
    expect(p.lastYtd).toEqual({ count: 1, value: 5000 }); // Dec 30 2025 is after "same day last year"
    expect(p.ytdChange).toBe(2);
  });
  it("shape: lead time and booking size over the last 12 months", () => {
    const sh = bookingShape(rows, today);
    expect(sh.n).toBe(6); // includes Dec 30 2025, inside the last 12 months
    expect(sh.avgValue).toBe(4000);
    expect(sh.medianValue).toBe(3000);
    expect(sh.medianLeadDays).toBeGreaterThan(60);
  });
  it("forward book, cash due, busy dates and venues", () => {
    expect(forwardBook(rows, today)[0]).toMatchObject({ days: 90, events: 2, value: 4000, balance: 3500 }); // Mar 27 is day 91
    const c = cashDue(rows, today);
    expect(c[1]).toEqual({ month: "2027-01", events: 2, balance: 3500 });
    expect(busyDates(rows, today)).toMatchObject({ daysWith2: 1, peak: 2, dates: [{ date: "2027-01-23", events: 2, value: 4000 }] });
    const v = topVenues(rows, today);
    expect(v[0]).toMatchObject({ venue: "Paradise", events: 3, value: 8000 });
    expect(v.find((x) => x.venue === "Venue not set")).toBeTruthy();
    const merged = topVenues([s("2026-12-01", "2027-02-01", 100, 0, "Paradise - Queen Victoria"), s("2026-12-01", "2027-02-02", 50, 0, "Paradise- Queen  Victoria")], today);
    expect(merged).toEqual([{ venue: "Paradise - Queen Victoria", events: 2, value: 150, share: 1 }]);
  });
});

import { busyWindows } from "@/lib/order-book";
describe("busy dates as weekend windows (day before and after)", () => {
  const s = (eventDate: string, total = 1000) => ({ bookedOn: "2026-11-01", eventDate, total, balance: 0, venue: "Paradise" });
  it("shows the day before and after each busy day, with each day's count", () => {
    const w = busyWindows([s("2027-01-22"), s("2027-01-23"), s("2027-01-23"), s("2027-01-23", 2000)], "2026-12-26");
    expect(w).toEqual([{ start: "2027-01-22", end: "2027-01-24", events: 4, value: 5000, days: [
      { date: "2027-01-22", events: 1, busy: false }, { date: "2027-01-23", events: 3, busy: true }, { date: "2027-01-24", events: 0, busy: false },
    ] }]);
  });
  it("merges busy days that are close (Sat and the next Mon) into one window; far ones stay apart", () => {
    const w = busyWindows([s("2027-06-12"), s("2027-06-12"), s("2027-06-14"), s("2027-06-14"), s("2027-07-10"), s("2027-07-10")], "2026-12-26");
    expect(w.map((x) => [x.start, x.end, x.events])).toEqual([["2027-06-11", "2027-06-15", 4], ["2027-07-09", "2027-07-11", 2]]);
  });
  it("past days and single-event days don't make a window", () => {
    expect(busyWindows([s("2026-12-01"), s("2026-12-01"), s("2027-02-01")], "2026-12-26")).toEqual([]);
  });
});
